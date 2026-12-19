import assert from "node:assert/strict";
import { mkdtemp, rmdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { canonical } from "../packages/content-schema/src/canonical.ts";
import {
  identity,
  recordSchema,
  type ContentRecord,
  type Registry,
} from "../packages/content-schema/src/model.ts";
import { validateRegistry } from "../packages/content-schema/src/validation.ts";
import { numericQuestionShape } from "../infrastructure/editorial/statistics.ts";
import {
  questionSignature,
  validateQuestionRegistration,
} from "./question-registration.ts";

type Controls = Pick<Registry, "sources" | "rights" | "licenses">;
type ProductionInput = Controls & { records: unknown[] };
type NamedBatch = { id: string; batch: ProductionInput };

/** Validate each immutable batch with its exact dependency closure. Global
 * record/provenance uniqueness and current question signatures live on disk. */
export async function compareProductionBatches(
  privateFolder: string,
  baseline: Registry,
  current: NamedBatch,
  prior: AsyncIterable<NamedBatch>,
) {
  const directory = await mkdtemp(join(privateFolder, ".production-index-"));
  const path = join(directory, "comparison.sqlite");
  const db = new DatabaseSync(path);
  try {
    db.exec(`PRAGMA journal_mode=DELETE;
      PRAGMA temp_store=FILE;
      CREATE TABLE records(
        id TEXT NOT NULL, revision INTEGER NOT NULL, body TEXT NOT NULL,
        kind TEXT NOT NULL, state TEXT NOT NULL, origin TEXT NOT NULL,
        signature TEXT, shape TEXT, PRIMARY KEY(id, revision)
      );
      CREATE TABLE sources(id TEXT PRIMARY KEY, target TEXT NOT NULL, body TEXT NOT NULL);
      CREATE INDEX sources_by_target ON sources(target);
      CREATE TABLE rights(id TEXT PRIMARY KEY, target TEXT NOT NULL, body TEXT NOT NULL);
      CREATE INDEX rights_by_target ON rights(target);
      CREATE TABLE licenses(id TEXT PRIMARY KEY, body TEXT NOT NULL);`);
    const recordInsert = db.prepare(
      "INSERT INTO records VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    );
    const sourceInsert = db.prepare("INSERT INTO sources VALUES (?, ?, ?)");
    const rightsInsert = db.prepare("INSERT INTO rights VALUES (?, ?, ?)");
    const licenseInsert = db.prepare("INSERT INTO licenses VALUES (?, ?)");
    const getLicense = db.prepare("SELECT body FROM licenses WHERE id=?");
    const history = db.prepare(
      "SELECT body FROM records WHERE id=? ORDER BY revision",
    );
    const getSources = db.prepare("SELECT body FROM sources WHERE target=?");
    const getRights = db.prepare("SELECT body FROM rights WHERE target=?");

    function insert(input: ProductionInput, file: string, foundation = false) {
      const records = input.records.map((row) => recordSchema.parse(row));
      const ids = new Set(records.map(identity));
      db.exec("BEGIN");
      try {
        for (const record of records) {
          if (!foundation) {
            assert.equal(record.origin, "authored", file);
            assert.equal(record.state, "DRAFT", file);
          }
          const question = record.kind === "question";
          recordInsert.run(
            record.id,
            record.revision,
            JSON.stringify(record),
            record.kind,
            record.state,
            record.origin,
            question ? questionSignature(record) : null,
            question && record.origin !== "test"
              ? numericQuestionShape(record)
              : null,
          );
        }
        for (const source of input.sources) {
          assert.ok(ids.has(identity(source.target)), file + ": source target");
          sourceInsert.run(
            source.id,
            identity(source.target),
            JSON.stringify(source),
          );
        }
        for (const right of input.rights) {
          assert.ok(ids.has(identity(right.target)), file + ": rights target");
          rightsInsert.run(
            right.id,
            identity(right.target),
            JSON.stringify(right),
          );
        }
        const licenseIds = new Set<string>();
        for (const license of input.licenses) {
          assert.ok(
            !licenseIds.has(license.id),
            file + ": duplicate license ID",
          );
          licenseIds.add(license.id);
          const saved = getLicense.get(license.id);
          if (saved) assert.equal(String(saved.body), canonical(license));
          else licenseInsert.run(license.id, canonical(license));
        }
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw new Error(`${file}: invalid or duplicate content/provenance`, {
          cause: error,
        });
      }
      return records;
    }

    function closure(
      own: ContentRecord[],
      licenses: Registry["licenses"],
      file: string,
    ) {
      const pending = new Set(
        [...baseline.records, ...own].map((row) => row.id),
      );
      const added = new Set<string>();
      const records: ContentRecord[] = [];
      const sources: Registry["sources"] = [];
      const rights: Registry["rights"] = [];
      const usedLicenses = new Set(
        [...baseline.licenses, ...licenses].map((row) => row.id),
      );
      for (const id of pending) {
        // All revisions of each logical ID are needed to validate its chain.
        for (const saved of history.iterate(id)) {
          const row = recordSchema.parse(JSON.parse(String(saved.body)));
          const key = identity(row);
          if (added.has(key)) continue;
          added.add(key);
          records.push(row);
          for (const { target } of row.links) pending.add(target.id);
          if (row.previous) pending.add(row.previous.id);
          for (const discipline of row.disciplines) pending.add(discipline);
          for (const entry of getSources.iterate(key))
            sources.push(
              JSON.parse(String(entry.body)) as Registry["sources"][number],
            );
          for (const entry of getRights.iterate(key)) {
            const right = JSON.parse(
              String(entry.body),
            ) as Registry["rights"][number];
            rights.push(right);
            usedLicenses.add(right.licenseId);
          }
        }
      }
      const licenseRows = [...usedLicenses].flatMap((id) => {
        const row = getLicense.get(id);
        return row
          ? [JSON.parse(String(row.body)) as Registry["licenses"][number]]
          : [];
      });
      return validateRegistry(
        { ...baseline, records, sources, rights, licenses: licenseRows },
        file,
      );
    }

    insert(baseline, "foundation registry", true);
    assert.ok(
      current.batch.licenses.every(
        (row) => !baseline.licenses.some(({ id }) => id === row.id),
      ),
      "Duplicate current license ID",
    );
    let peakClosureRecords = 0;
    for await (const { id, batch } of prior) {
      const own = insert(batch, id);
      const registry = closure(own, batch.licenses, id);
      peakClosureRecords = Math.max(
        peakClosureRecords,
        registry.records.length,
      );
      await validateQuestionRegistration(registry);
    }
    const own = insert(current.batch, current.id);
    const registry = closure(own, current.batch.licenses, current.id);
    peakClosureRecords = Math.max(peakClosureRecords, registry.records.length);
    await validateQuestionRegistration(registry);
    // A retired revision cannot contribute a current independent question.
    const duplicateCount = (column: "signature" | "shape") => {
      const result = db
        .prepare(
          `WITH latest AS (
          SELECT id, MAX(revision) AS revision FROM records GROUP BY id
        ), duplicates AS (
          SELECT COUNT(*) - 1 AS count FROM records r JOIN latest l
            ON r.id=l.id AND r.revision=l.revision
          WHERE r.${column} IS NOT NULL AND r.state NOT IN ('WITHDRAWN','ARCHIVED','DEPRECATED')
          GROUP BY r.${column} HAVING COUNT(*) > 1
        ) SELECT COALESCE(SUM(count),0) AS count FROM duplicates`,
        )
        .get();
      return Number(result!.count);
    };
    const count = db
      .prepare("SELECT COUNT(*) AS count FROM records WHERE kind='question'")
      .get();
    const logicalCount = db
      .prepare(
        `SELECT COUNT(*) AS count FROM records r
      WHERE r.kind='question' AND r.state NOT IN ('WITHDRAWN','ARCHIVED','DEPRECATED')
      AND NOT EXISTS (SELECT 1 FROM records n WHERE n.id=r.id AND n.revision>r.revision)`,
      )
      .get();
    return {
      registry,
      exactDuplicates: duplicateCount("signature"),
      numericPatternCandidates: duplicateCount("shape"),
      comparedQuestions: Number(count!.count),
      comparedLogicalQuestions: Number(logicalCount!.count),
      peakClosureRecords,
    };
  } finally {
    db.close();
    await unlink(path);
    await rmdir(directory);
  }
}
