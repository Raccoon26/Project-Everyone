import { mkdtemp, readdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { resourceUsage } from "node:process";
import { editorialWorkspace } from "../infrastructure/editorial/workspace.ts";
import { checkedDirectory } from "../packages/content-schema/src/snapshot.ts";
import type { Grant } from "../packages/content-schema/src/editorial.ts";
import { record, target } from "../tests/fixtures/content-engine.ts";
import { editorialSeed } from "../tests/fixtures/editorial.ts";
import { readWorkspace } from "./content-input.ts";
import { validateQuestionRegistration } from "./question-registration.ts";

const count = Number(process.argv[2] ?? "1000");
if (![1000, 10000, 100000].includes(count))
  throw new Error("Use 1000, 10000 or 100000");
const writer: Grant = { role: "writer", actor: "scale-writer" };
const publisher: Grant = { role: "publisher", actor: "scale-publisher" };
const operations: Grant = { role: "operations", actor: "scale-operations" };
const date = Date.parse("2026-06-01T00:00:00Z");
const reason = "Synthetic DEV-20 scale measurement";
const parent = await checkedDirectory(
  resolve(process.env.PE_ADMIN_STORE ?? ".content-store"),
  true,
);
const directory = await mkdtemp(join(parent, "scale-editorial-"));
const foundation = (await readWorkspace()).registry;
const seed = editorialSeed();
seed.records.push(
  ...foundation.records.filter((row) => row.kind === "discipline"),
);
seed.locales = [...new Set([...seed.locales, ...foundation.locales])];
const workspace = await editorialWorkspace(directory, seed, {
  channel: "test",
  maxBatch: 10000,
});
const timed = async <T>(run: () => Promise<T>) => {
  const before = performance.now();
  const value = await run();
  return { value, ms: performance.now() - before };
};
const run = (grant: Grant, command: Parameters<typeof workspace.perform>[2]) =>
  workspace.perform(grant, crypto.randomUUID(), command, date);

async function size(directory: string): Promise<number> {
  const entries = await readdir(directory, { withFileTypes: true });
  const sizes = await Promise.all(
    entries.map(async (item) =>
      item.isDirectory()
        ? size(join(directory, item.name))
        : (await stat(join(directory, item.name))).size,
    ),
  );
  return sizes.reduce((sum, value) => sum + value, 0);
}
try {
  const disciplines = seed.records
    .filter((row) => row.kind === "discipline")
    .map((row) => row.id);
  const generated = await timed(async () =>
    Array.from({ length: count }, (_, i) =>
      record(
        "question:scale-" + String(i).padStart(6, "0"),
        "question",
        {
          prompt: "Synthetic scale prompt " + (i % 997),
          type: "boolean",
        },
        {
          disciplines: [disciplines[i % disciplines.length]!],
          title: "Batch candidate " + i,
        },
      ),
    ),
  );
  let batchMs = 0;
  let batches = 0;
  for (let i = 0; i < count; i += 10000) {
    const rows = generated.value.slice(i, i + 10000);
    const result = await timed(() =>
      run(writer, {
        action: "batch",
        reason,
        dryRun: false,
        records: rows,
        sources: [],
        rights: [],
        licenses: [],
      }),
    );
    batchMs += result.ms;
    batches++;
  }
  const duplicate = await timed(() =>
    validateQuestionRegistration({
      ...seed,
      records: [...seed.records, ...generated.value],
    }),
  );
  const pages: number[] = [];
  let returnedRows = 0;
  for (let i = 0; i < 100; i++) {
    const before = performance.now();
    const result = workspace.list({
      q: "Batch candidate",
      kind: "question",
      discipline: disciplines[i % disciplines.length],
      limit: 25,
    });
    returnedRows += result.rowsRead;
    pages.push(performance.now() - before);
  }
  pages.sort((a, b) => a - b);
  const members = [target(seed.records[0]!)];
  const stage = await timed(() =>
    run(publisher, { action: "stage", release: "scale-base", reason, members }),
  );
  await run(publisher, { action: "activate", release: "scale-base", reason });
  await run(publisher, {
    action: "stage",
    release: "scale-next",
    reason,
    members,
  });
  await run(publisher, { action: "activate", release: "scale-next", reason });
  const rollback = await timed(() =>
    run(operations, { action: "rollback", release: "scale-base", reason }),
  );
  console.log(
    JSON.stringify(
      {
        directory,
        count,
        disciplines: disciplines.length,
        batches,
        generateMs: generated.ms,
        batchMs,
        duplicateMs: duplicate.ms,
        duplicateCandidates: duplicate.value.duplicates.length,
        listP50Ms: pages[49],
        listP95Ms: pages[94],
        peakRssKiB: resourceUsage().maxRSS,
        storageBytes: await size(directory),
        candidateMs: stage.ms,
        rollbackMs: rollback.ms,
        candidateRecords: members.length,
        returnedSqliteRows: returnedRows,
        insertedRecordRows: count,
        cloudflareD1Requests: 0,
      },
      null,
      2,
    ),
  );
} finally {
  workspace.close();
}
