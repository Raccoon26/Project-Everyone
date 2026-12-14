import {
  inspectBackup,
  exportBackup,
} from "../../../../packages/progress-engine/src/backup.ts";
import {
  stamp,
  type Row,
  type RecordOf,
} from "../../../../packages/progress-engine/src/model.ts";
import { Progress } from "../../../../packages/progress-engine/src/progress.ts";
import { indexedStore } from "../../../../packages/progress-engine/src/store.ts";
import {
  initialSchedule,
  nextSchedule,
  ratings,
} from "../../../../packages/review-engine/src/scheduler.ts";
import { evidence } from "../../../../packages/review-engine/src/recommend.ts";

declare global {
  interface Window {
    runReviewBenchmark: (
      size: number,
      repetitions: number,
    ) => Promise<Record<string, unknown>>;
  }
}

const day = 86_400_000;
const base = Date.parse("2025-06-12T00:00:00Z");
const id = (index: number, group: number) =>
  "9c9f1213-7272-4a3a-8010-" +
  (group * 1_000_000 + index).toString(16).padStart(12, "0");
async function timed<T>(work: () => T | Promise<T>) {
  const start = performance.now();
  const data = await work();
  return { data, ms: Math.round((performance.now() - start) * 100) / 100 };
}
window.runReviewBenchmark = async (size, repetitions) => {
  if (![1000, 10000, 100000].includes(size) || ![1, 5].includes(repetitions))
    throw new Error("Unsupported scale");
  const open = await timed(async () =>
    Progress.open(await indexedStore("review-" + crypto.randomUUID())),
  );
  const engine = open.data;
  const target = await Progress.open(
    await indexedStore("review-restore-" + crypto.randomUUID()),
  );
  try {
    const bulk = await timed(async () => {
      for (let offset = 0; offset < size; offset += 500) {
        const records: Row[] = [];
        for (let i = offset; i < Math.min(offset + 500, size); i++) {
          const context = {
            discipline: "discipline:" + String((i % 23) + 1).padStart(2, "0"),
            level: i % 10,
          };
          const key = id(i, 0),
            session = id(i, 1);
          let schedule = initialSchedule(base);
          const events: Row[] = [];
          for (let j = 0; j < repetitions; j++) {
            const at = base + day * (j + 1) + i;
            const rating = ratings[(i + j) % 4]!;
            const current = nextSchedule(schedule, rating, at);
            events.push({
              ...stamp(context, at, "UTC"),
              id: id(i, j + 2),
              kind: "review-event",
              item: key,
              sessionId: session,
              previous: schedule,
              resulting: current,
              outcome: { kind: "self", rating },
            });
            schedule = current;
          }
          records.push(
            {
              ...stamp(
                context,
                schedule.lastReviewedAt,
                "UTC",
                repetitions + 1,
              ),
              id: key,
              kind: "review-card",
              front: "Synthetic recall " + i,
              back: "Synthetic answer " + i,
              form: "recall",
              created: base,
              control: "active",
              important: false,
              tags: [],
              decks: [],
              schedule,
            },
            ...events,
          );
        }
        await engine.importRows(records, false);
      }
    });
    const limit = Date.now();
    const due = await timed(() =>
      engine.query({
        kind: "review-card",
        due: { through: limit },
        limit: 25,
        ascending: true,
      }),
    );
    const count = await timed(() => engine.review.count(limit));
    const facet = await timed(() =>
      engine.query({
        kind: "review-card",
        scope: "discipline=discipline:23",
        due: { through: limit },
        limit: 25,
        ascending: true,
      }),
    );
    const queue = await timed(async () => {
      const batch = await engine.query({
        kind: "review-card",
        due: { through: limit },
        limit: 100,
        ascending: true,
      });
      return batch.records.map(({ id }) => id);
    });
    const card = due.data.records[0] as RecordOf<"review-card">;
    const single = await timed(() =>
      engine.review.rate({
        id: card.id,
        expected: card.revision,
        eventId: crypto.randomUUID(),
        sessionId: crypto.randomUUID(),
        rating: "hard",
        at: limit,
      }),
    );
    const ratingsMs = await timed(() => {
      let state = initialSchedule(base);
      for (let i = 0; i < 10000; i++)
        state = nextSchedule(state, ratings[i % 4]!, base + i * 1000);
      return state.reviewCount;
    });
    const weakness = await timed(() => evidence([]));
    const backup = await timed(() => exportBackup(engine));
    const inspection = await timed(() =>
      inspectBackup(new Blob([backup.data])),
    );
    const rebuild = await timed(() => {
      const totals = new Map<string, number>();
      for (const row of inspection.data.records) {
        if (row.kind !== "review-event" || row.outcome.kind !== "self")
          continue;
        const result = nextSchedule(row.previous, row.outcome.rating, row.at);
        if (result.dueAt !== row.resulting.dueAt)
          throw new Error("Mismatched rebuilt schedule");
        totals.set(
          row.item,
          Math.max(totals.get(row.item) ?? 0, result.reviewCount),
        );
      }
      return totals.size;
    });
    const restored = await timed(() =>
      target.importRows(inspection.data.records, true),
    );
    const estimated = await navigator.storage.estimate();
    if (
      !card ||
      count.data !== size ||
      rebuild.data !== size ||
      restored.data.inserted !== size * (1 + repetitions) + 1
    )
      throw new Error("Review benchmark round trip mismatch");
    return {
      size,
      events: size * repetitions,
      openMs: open.ms,
      bulkMs: bulk.ms,
      singleMs: single.ms,
      dueMs: due.ms,
      countMs: count.ms,
      scopeMs: facet.ms,
      queueMs: queue.ms,
      queueSize: queue.data.length,
      calculate10000Ms: ratingsMs.ms,
      noEvidenceMs: weakness.ms,
      rebuildMs: rebuild.ms,
      backupMs: backup.ms,
      inspectMs: inspection.ms,
      restoreMs: restored.ms,
      backupBytes: new Blob([backup.data]).size,
      originEstimateBytes: estimated.usage,
    };
  } finally {
    engine.store.close();
    target.store.close();
  }
};
