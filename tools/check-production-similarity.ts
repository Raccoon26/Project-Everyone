import assert from "node:assert/strict";
import { lstat, mkdtemp, open, rmdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { sha256 } from "../packages/content-schema/src/canonical.ts";
import { normalizeLabel } from "../packages/content-schema/src/questions.ts";
import {
  recordSchema,
  type ContentRecord,
} from "../packages/content-schema/src/model.ts";
import {
  checkedDirectory,
  checkedFile,
} from "../packages/content-schema/src/snapshot.ts";
import { readJson } from "./content-input.ts";

const retired = new Set(["WITHDRAWN", "ARCHIVED", "DEPRECATED"]);
const grams = (prompt: string) => {
  const text = [
    ...normalizeLabel(prompt)
      .replace(/\p{N}+/gu, "#")
      .replace(/[^\p{L}\p{M}#]+/gu, ""),
  ];
  const result = new Set<string>();
  for (let i = 0; i + 2 < text.length; i++)
    result.add(text.slice(i, i + 3).join(""));
  return result;
};
type Entry = { id: string; sha256: string };
const threshold = 0.45;

async function questions(root: string, entry: Entry) {
  assert.match(entry.id, /^dev21-batch-[0-9]{2,}$/u);
  assert.match(entry.sha256, /^[a-f0-9]{64}$/u);
  const file = join(root, entry.id.slice(6), "registration.json");
  assert.ok(
    (await lstat(file)).size <= 4 * 1024 * 1024,
    "Use a bounded production batch",
  );
  const bytes = await checkedFile(file);
  assert.equal(sha256(bytes), entry.sha256, entry.id);
  const parsed = JSON.parse(bytes.toString("utf8")) as { records: unknown[] };
  return {
    bytes: bytes.length,
    rows: parsed.records
      .map((row) => recordSchema.parse(row))
      .filter((row) => row.kind === "question" && row.origin === "authored"),
  };
}

export async function checkProductionSimilarity(
  root: string,
  entries: Entry[],
  id: string,
) {
  const started = performance.now();
  assert.match(id, /^dev21-batch-[0-9]{2,}$/u);
  const current = entries.findIndex((entry) => entry.id === id);
  assert.ok(current >= 0, "Register the batch in the production ledger first");
  const parent = await checkedDirectory(root);
  const batch = await checkedDirectory(join(parent, id.slice(6)));
  // Each run gets a new report path. Previous private verification evidence is preserved.
  const outputDirectory = await mkdtemp(join(batch, "similarity-"));
  const candidateFile = join(outputDirectory, "candidates.jsonl");
  const report = await open(candidateFile, "wx");
  const temporary = await mkdtemp(join(parent, ".similarity-index-"));
  const dbPath = join(temporary, "index.sqlite");
  const db = new DatabaseSync(dbPath);
  let priorBytes = 0;
  try {
    db.exec(`PRAGMA journal_mode=DELETE;
      PRAGMA temp_store=FILE;
      CREATE TABLE questions(id TEXT PRIMARY KEY,revision INTEGER NOT NULL,locale TEXT NOT NULL,active INTEGER NOT NULL,gram_count INTEGER NOT NULL,objective TEXT NOT NULL);
      CREATE TABLE trigrams(gram TEXT NOT NULL,id TEXT NOT NULL,PRIMARY KEY(gram,id));
      CREATE INDEX trigrams_by_id ON trigrams(id);`);
    const get = db.prepare("SELECT revision FROM questions WHERE id=?");
    const save = db.prepare(`INSERT INTO questions VALUES(?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,locale=excluded.locale,
      active=excluded.active,gram_count=excluded.gram_count,objective=excluded.objective`);
    const clear = db.prepare("DELETE FROM trigrams WHERE id=?");
    const add = db.prepare("INSERT INTO trigrams VALUES(?,?)");
    function index(row: ContentRecord) {
      const previous = get.get(row.id);
      if (previous && Number(previous.revision) >= row.revision) return false;
      clear.run(row.id);
      const active = !retired.has(row.state);
      const values = active
        ? grams(String(row.data.prompt))
        : new Set<string>();
      const objective =
        row.links.find(({ role }) => role === "objective")?.target.id ?? "";
      save.run(
        row.id,
        row.revision,
        row.locale,
        Number(active),
        values.size,
        objective,
      );
      for (const gram of values) add.run(gram, row.id);
      return active;
    }
    for (const entry of entries.slice(0, current)) {
      const input = await questions(parent, entry);
      priorBytes += input.bytes;
      db.exec("BEGIN");
      try {
        for (const row of input.rows) index(row);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    }
    const previous = db
      .prepare("SELECT COUNT(*) AS count FROM questions WHERE active=1")
      .get();
    const input = await questions(parent, entries[current]!);
    const query =
      db.prepare(`SELECT q.id,q.revision,q.objective,q.gram_count,COUNT(*) AS intersection
      FROM trigrams mine JOIN trigrams other ON mine.gram=other.gram AND mine.id<>other.id
      JOIN questions q ON q.id=other.id WHERE mine.id=? AND q.locale=? AND q.active=1
      GROUP BY q.id HAVING CAST(COUNT(*) AS REAL)/(?+q.gram_count-COUNT(*))>=?
      ORDER BY CAST(COUNT(*) AS REAL)/(?+q.gram_count-COUNT(*)) DESC,q.id`);
    let candidateCount = 0;
    let shortPrompts = 0;
    for (const row of input.rows) {
      if (!index(row)) continue;
      const size = grams(String(row.data.prompt)).size;
      if (size < 8) {
        shortPrompts++;
        continue;
      }
      for (const match of query.iterate(
        row.id,
        row.locale,
        size,
        threshold,
        size,
      )) {
        const common = Number(match.intersection);
        const objective = row.links.find(({ role }) => role === "objective")
          ?.target.id;
        const candidate = {
          question: row.id,
          prior: match.id,
          priorRevision: Number(match.revision),
          sameObjective: Boolean(objective) && match.objective === objective,
          score: Number(
            (common / (size + Number(match.gram_count) - common)).toFixed(3),
          ),
        };
        await report.writeFile(JSON.stringify(candidate) + "\n");
        candidateCount++;
      }
    }
    await report.sync();
    return {
      id,
      priorQuestions: Number(previous!.count),
      newQuestions: input.rows.length,
      priorBytes,
      threshold,
      method:
        "number-normalized character trigram Jaccard (lexical candidates)",
      candidateCount,
      shortPrompts,
      candidateFile,
      milliseconds: Math.round(performance.now() - started),
      peakRssKiB: process.resourceUsage().maxRSS,
    };
  } finally {
    await report.close();
    db.close();
    await unlink(dbPath);
    await rmdir(temporary);
  }
}

if (import.meta.main) {
  const id = process.argv[2];
  assert.ok(
    id && /^dev21-batch-[0-9]{2,}$/u.test(id),
    "Provide a production ledger ID",
  );
  const ledger = (await readJson("docs/content/production-ledger.json")) as {
    batches: Entry[];
  };
  console.log(
    JSON.stringify(
      await checkProductionSimilarity(
        ".content-store/dev21",
        ledger.batches,
        id,
      ),
    ),
  );
}
