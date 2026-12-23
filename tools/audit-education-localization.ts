import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { lstat, realpath, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  identity,
  type ContentRecord,
  type Registry,
} from "../packages/content-schema/src/model.ts";
import {
  fingerprint,
  sha256,
  canonical,
} from "../packages/content-schema/src/canonical.ts";
import {
  educationLocalizationInventory,
  educationCandidateProblems,
  educationCandidateSignals,
} from "../packages/content-schema/src/education-localization.ts";
import { originalOf } from "../packages/content-schema/src/translation.ts";
import {
  indexRecords,
  isWithdrawn,
  validateRegistry,
} from "../packages/content-schema/src/validation.ts";
import { publication } from "../packages/content-schema/src/publication.ts";
import {
  checkedDirectory,
  checkedFile,
} from "../packages/content-schema/src/snapshot.ts";

const { values } = parseArgs({
  options: {
    plan: { type: "boolean" },
    batch: { type: "string" },
    registered: { type: "boolean" },
  },
});
const started = performance.now();
await checkedDirectory(".content-store/dev20-authoring");
const file = resolve(".content-store/dev20-authoring/editorial.sqlite");
const info = await lstat(file);
assert(
  info.isFile() &&
    info.nlink === 1 &&
    !info.isSymbolicLink() &&
    (await realpath(file)) === file,
);
const db = new DatabaseSync(file, { readOnly: true });
try {
  assert.equal(
    db.prepare("PRAGMA integrity_check").get()?.integrity_check,
    "ok",
  );
  const controls = JSON.parse(
    String(db.prepare("SELECT body FROM controls WHERE slot=1").get()?.body),
  ) as Omit<Registry, "records">;
  const records = db
    .prepare("SELECT body FROM records ORDER BY id,revision")
    .all()
    .map(({ body }) => JSON.parse(String(body)) as ContentRecord);
  const registry = validateRegistry(
    { ...controls, records },
    "local education localization inventory",
  );
  const inventory = educationLocalizationInventory(registry);
  const { exact: current, history } = indexRecords(records);
  let batchEvidence;
  if (values.batch) {
    const path = resolve(values.batch);
    assert(
      path.startsWith(resolve(".content-store") + "/") ||
        path.startsWith(resolve(".content-store") + "\\"),
      "Batch must be in the private project content store",
    );
    await checkedFile(path);
    const batch = JSON.parse(await readFile(path, "utf8")) as Pick<
      Registry,
      "records" | "sources" | "rights" | "licenses"
    >;
    assert(batch.records.length > 0);
    const pairs = new Set<string>();
    const scriptSignals: Record<string, number> = {};
    for (const candidate of batch.records) {
      assert.equal(candidate.kind, "translation");
      assert.equal(candidate.state, "DRAFT");
      const original = originalOf(candidate);
      assert(
        original && current.has(identity(original)),
        "Exact original missing",
      );
      const source = current.get(identity(original))!;
      assert.equal(
        history.get(source.id)?.at(-1)?.revision,
        source.revision,
        "Source edition changed",
      );
      assert(
        !["ARCHIVED", "DEPRECATED", "WITHDRAWN"].includes(source.state) &&
          !isWithdrawn(registry, source) &&
          !registry.replacements.some(
            ({ from }) => identity(from) === identity(source),
          ),
        "Inactive original",
      );
      assert.equal(source.origin, "authored");
      assert.equal(source.purpose, "learning");
      assert(registry.locales.includes(candidate.locale));
      const pair = identity(source) + ":" + candidate.locale;
      assert(!pairs.has(pair), "Duplicate candidate in batch");
      pairs.add(pair);
      const problems = educationCandidateProblems(candidate, source, (key) =>
        current.get(identity(key)),
      );
      assert.deepEqual(problems, [], identity(candidate));
      for (const signal of educationCandidateSignals(candidate, source))
        scriptSignals[signal] = (scriptSignals[signal] ?? 0) + 1;
      const sources = batch.sources.filter(
        (row) => identity(row.target) === identity(candidate),
      );
      assert(
        sources.length &&
          sources.every((row) =>
            batch.rights.some(
              (right) =>
                right.sourceId === row.id &&
                identity(right.target) === identity(candidate) &&
                !right.verified &&
                !right.redistribute &&
                !right.education &&
                !right.modify,
            ),
          ),
        "Pending rights evidence missing",
      );
      if (values.registered) {
        const saved = current.get(identity(candidate));
        assert(saved && fingerprint(saved) === fingerprint(candidate));
        assert(["DRAFT", "IN_REVIEW"].includes(saved.state));
        assert(
          !registry.approvals.some(
            (row) => identity(row.target) === identity(candidate),
          ),
        );
      }
    }
    batchEvidence = {
      candidates: pairs.size,
      bytes: Buffer.byteLength(JSON.stringify(batch)),
      digest: sha256(canonical(batch)),
      registered: Boolean(values.registered),
      scriptSignals,
    };
  }
  const release = publication(registry, {
    id: "lq-03-audit",
    asOf: new Date().toISOString().slice(0, 10),
    channel: "public",
  });
  const candidateBytes = Buffer.byteLength(
    JSON.stringify(records.filter((row) => row.kind === "translation")),
  );
  console.log(
    JSON.stringify(
      {
        schemaVersion: 1,
        databaseIntegrity: "ok",
        registryDigest: sha256(canonical(registry)),
        ...inventory.summary,
        publicRecords: release.records.length,
        candidateRevisionBytes: candidateBytes,
        databaseBytes: info.size,
        batchEvidence,
        ...(values.plan
          ? {
              sourceQueue: inventory.sourceQueue,
              reviewQueue: inventory.reviewQueue,
              staleQueue: inventory.staleQueue,
              contractGaps: inventory.contractGaps,
              listingQueue: inventory.listingQueue,
            }
          : {}),
        peakRssKiB: process.resourceUsage().maxRSS,
        elapsedMs: Math.round(performance.now() - started),
      },
      null,
      2,
    ),
  );
} finally {
  db.close();
}
