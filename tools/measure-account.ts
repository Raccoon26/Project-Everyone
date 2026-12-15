import { transferLimit } from "../infrastructure/account/contracts.ts";
import {
  exportBackup,
  inspectBackup,
} from "../packages/progress-engine/src/backup.ts";
import { type RecordOf, stamp } from "../packages/progress-engine/src/model.ts";
import { Progress } from "../packages/progress-engine/src/progress.ts";
import { memoryStore } from "../packages/progress-engine/src/store.ts";

const count = Number(process.argv[2] ?? 1000);
if (!Number.isSafeInteger(count) || count < 1 || count > 100_000)
  throw new Error("Use a synthetic sample of 1 through 100,000 notes");

const mark = () => ({
  start: performance.now(),
  rss: process.memoryUsage.rss(),
});
const result = (from: ReturnType<typeof mark>) => ({
  ms: Math.round((performance.now() - from.start) * 100) / 100,
  rssChangeBytes: process.memoryUsage.rss() - from.rss,
});
const savedAt = Date.UTC(2026, 0, 1);
const progress = await Progress.open(memoryStore());
const fixtures = mark();
for (let start = 0; start < count; start += 5000) {
  const batch: RecordOf<"note">[] = [];
  for (let index = start; index < Math.min(start + 5000, count); index++) {
    batch.push({
      ...stamp({}, savedAt + index, "UTC"),
      kind: "note",
      id: crypto.randomUUID(),
      title: "DEV13 synthetic note",
      body: "Synthetic review record " + index,
      tags: ["synthetic"],
      created: savedAt + index,
    });
  }
  await progress.importRows(batch, false);
}
const seed = result(fixtures);
const lookup = mark();
const page = await progress.query({ kind: "note", limit: 64 });
const firstPage = { ...result(lookup), notes: page.records.length };
const preparing = mark();
let preview;
try {
  const body = new Blob([
    await exportBackup(progress, undefined, transferLimit),
  ]);
  const captured = result(preparing);
  const checking = mark();
  const inspected = await inspectBackup(body);
  preview = {
    ...captured,
    bytes: body.size,
    validation: result(checking),
    notes: inspected.counts.note,
  };
} catch (error) {
  if (
    !(error instanceof Error) ||
    error.message !== "Choose a narrower export scope"
  )
    throw error;
  preview = { ...result(preparing), bounded: true };
}
const after = (await progress.query({ kind: "note", limit: 64 })).records
  .length;
if (after !== page.records.length) throw new Error("Local records changed");
console.log(
  JSON.stringify({
    syntheticNotes: count,
    runtime: process.version,
    seed,
    firstPage,
    preview,
    maxRssKiB: process.resourceUsage().maxRSS,
  }),
);
