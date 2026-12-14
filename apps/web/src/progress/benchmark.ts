import { indexedStore } from "../../../../packages/progress-engine/src/store.ts";
import { Progress } from "../../../../packages/progress-engine/src/progress.ts";
import {
  attemptId,
  rows,
  stamp,
  type Row,
} from "../../../../packages/progress-engine/src/model.ts";
import {
  exportBackup,
  inspectBackup,
} from "../../../../packages/progress-engine/src/backup.ts";
import { totals } from "../../../../packages/progress-engine/src/statistics.ts";

declare global {
  interface Window {
    runProgressBenchmark: (size: number) => Promise<Record<string, unknown>>;
  }
}
const started = Date.parse("2026-01-01T00:00:00Z");
const id = (index: number, group: number) =>
  "b9ec7452-0d89-4e25-8be2-" +
  (group * 1_000_000 + index).toString(16).padStart(12, "0");
async function measured<T>(work: () => Promise<T>) {
  const start = performance.now();
  const data = await work();
  return { data, ms: Math.round((performance.now() - start) * 100) / 100 };
}
window.runProgressBenchmark = async (size) => {
  if (![1000, 10000, 100000].includes(size))
    throw new Error("Unsupported benchmark");
  const fresh = await measured(async () =>
    Progress.open(await indexedStore("benchmark-" + crypto.randomUUID())),
  );
  const db = fresh.data;
  const transfer = await Progress.open(
    await indexedStore("restore-" + crypto.randomUUID()),
  );
  const fixture = (i: number): Row[] => {
    const context = {
      discipline: "discipline:" + String((i % 23) + 1).padStart(2, "0"),
      level: i % 10,
    };
    const time = stamp(
      context,
      started + (i % 365) * 86400000 + (i % 80000) * 1000,
      "UTC",
    );
    const sessionId = id(i, 1);
    const question = { id: "question:synthetic-" + i, revision: 1 };
    const result = {
      question,
      evaluator: { id: "dev08-grading", version: 1 },
      status: "CORRECT",
      reason: "synthetic",
      assisted: false,
      score: { earned: 1, maximum: 1 },
    };
    const evaluationId = id(i, 3);
    return [
      rows.parse({
        ...time,
        id: id(i, 2),
        kind: "event",
        action: "active-time",
        sessionId,
        milliseconds: 1000,
        content: { id: "unit:fixture-" + i, revision: 1 },
      }),
      rows.parse({
        ...time,
        id: evaluationId,
        kind: "evaluation",
        attempt: attemptId(sessionId, 0),
        sessionId,
        content: question,
        result,
      }),
      rows.parse({
        ...time,
        id: attemptId(sessionId, 0),
        kind: "attempt",
        assessmentVersion: 1,
        ordinal: 0,
        sessionId,
        content: question,
        result,
        resultId: evaluationId,
        hint: false,
        explanationViewed: false,
      }),
    ];
  };
  try {
    const write = await measured(async () => {
      for (let offset = 0; offset < size; offset += 500) {
        const records = Array.from(
          { length: Math.min(500, size - offset) },
          (_, i) => fixture(offset + i),
        ).flat();
        await db.importRows(records, false);
      }
    });
    const single = await measured(() =>
      db.personal(
        {
          ...stamp(),
          kind: "note",
          id: crypto.randomUUID(),
          title: "Synthetic index note",
          body: "private-seed-probe",
          tags: [],
          created: Date.now(),
        },
        0,
      ),
    );
    const latest = await measured(() =>
      db.query({ kind: "attempt", limit: 25 }),
    );
    const stats = await measured(async () => totals(await db.daily()));
    const facets = await measured(() =>
      db.query({
        kind: "attempt",
        scope: "discipline=discipline:23",
        limit: 25,
      }),
    );
    const search = await measured(() =>
      db.query({ kind: "note", term: "private-seed-probe", limit: 25 }),
    );
    const backup = await measured(() => exportBackup(db));
    const parsed = await measured(() => inspectBackup(new Blob([backup.data])));
    const restore = await measured(() =>
      transfer.importRows(parsed.data.records, true),
    );
    const repeat = await measured(() =>
      transfer.importRows(parsed.data.records, false),
    );
    const rebuilt = await measured(async () => totals(await transfer.daily()));
    if (
      latest.data.records.length !== 25 ||
      !search.data.records.length ||
      stats.data.attempts !== size ||
      stats.data.milliseconds !== size * 1000 ||
      repeat.data.skipped !== size * 3 + 1 ||
      rebuilt.data.attempts !== size
    )
      throw new Error("Benchmark data did not round trip");
    const estimate = await navigator.storage.estimate?.();
    return {
      size,
      events: size,
      attempts: size,
      evaluationEvents: size,
      openMs: fresh.ms,
      writeMs: write.ms,
      singleMs: single.ms,
      recentMs: latest.ms,
      statisticsMs: stats.ms,
      facetMs: facets.ms,
      noteSearchMs: search.ms,
      backupMs: backup.ms,
      validateMs: parsed.ms,
      restoreAndRebuildMs: restore.ms,
      rebuiltReadMs: rebuilt.ms,
      duplicateMergeMs: repeat.ms,
      backupBytes: new TextEncoder().encode(backup.data).length,
      originEstimateBytes: estimate?.usage,
      viewport: { width: innerWidth, height: innerHeight },
    };
  } finally {
    db.store.close();
    transfer.store.close();
  }
};
