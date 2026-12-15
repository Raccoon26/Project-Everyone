import {
  archiveParts,
  discardArchive,
  prepareArchive,
  readArchive,
  stageArchive,
} from "../../../../packages/progress-engine/src/backup-archive.ts";
import {
  stamp,
  type RecordOf,
} from "../../../../packages/progress-engine/src/model.ts";
import { Progress } from "../../../../packages/progress-engine/src/progress.ts";
import { indexedStore } from "../../../../packages/progress-engine/src/store.ts";

declare global {
  interface Window {
    runOfflineBenchmark: (size: number) => Promise<Record<string, unknown>>;
  }
}

const at = Date.UTC(2026, 6, 12);
const make = (index: number): RecordOf<"note"> => ({
  ...stamp(
    {
      discipline: "discipline:" + String((index % 23) + 1).padStart(2, "0"),
      level: index % 10,
    },
    at,
    "UTC",
  ),
  kind: "note",
  id: "note:scale-" + String(index).padStart(9, "0"),
  title: "Synthetic note " + index,
  body: "Synthetic device study history for backup measurement.",
  tags: ["test"],
  created: at,
});

window.runOfflineBenchmark = async (size) => {
  if (![1000, 10000, 100000, 500000].includes(size))
    throw new Error("Unsupported measurement size");
  const source = await Progress.open(
    await indexedStore("offline-source-" + crypto.randomUUID()),
  );
  const target = await Progress.open(
    await indexedStore("offline-target-" + crypto.randomUUID()),
  );
  const metric: Record<string, unknown> = { size };
  const now = () => performance.now();
  async function timed<T>(name: string, work: () => Promise<T>) {
    const start = now();
    const result = await work();
    metric[name + "Ms"] = Math.round((now() - start) * 10) / 10;
    return result;
  }
  const origins: number[] = [];
  async function estimate() {
    const usage = (await navigator.storage.estimate()).usage;
    if (usage !== undefined) origins.push(usage);
  }
  try {
    await timed("seed", async () => {
      for (let offset = 0; offset < size; offset += 512) {
        await source.store.transaction(true, async (tx) => {
          await Promise.all(
            Array.from({ length: Math.min(512, size - offset) }, (_, index) =>
              tx.put(make(offset + index)),
            ),
          );
        });
      }
    });
    await target.personal(make(size), 0);
    await estimate();
    metric.originBeforeBytes = origins.at(-1);
    const prepared = await timed("prepare", () =>
      prepareArchive(source, "all"),
    );
    await estimate();
    const archived = await timed("assemble", async () => {
      const parts: Blob[] = [];
      for await (const part of archiveParts(source, prepared)) parts.push(part);
      return new Blob(parts);
    });
    metric.archiveBytes = archived.size;
    metric.chunks = prepared.chunks.length;
    const { offset } = await timed("manifest", () => readArchive(archived));
    const corrupted = new Blob([
      archived.slice(0, offset),
      new Uint8Array([42]),
      archived.slice(offset + 1),
    ]);
    await timed("rejectCorruption", async () => {
      try {
        await stageArchive(target, corrupted);
      } catch (error) {
        if (
          String(error).includes("checksum mismatch") &&
          (await target.get(make(size).id))
        )
          return;
        throw error;
      }
      throw new Error("Corrupted content was accepted");
    });
    const cancel = new AbortController();
    let stopped = 0;
    await timed("stageUntilCancel", async () => {
      try {
        await stageArchive(target, archived, cancel.signal, ({ rows }) => {
          if (rows >= 256) {
            stopped = now();
            cancel.abort();
          }
        });
      } catch (error) {
        if (cancel.signal.aborted && (await target.get(make(size).id))) {
          metric.cancelLatencyMs = Math.round((now() - stopped) * 10) / 10;
          return;
        }
        throw error;
      }
      throw new Error("Cancellation not observed");
    });
    await timed("stageResume", () => stageArchive(target, archived));
    await estimate();
    const preview = await timed("preview", () =>
      target.previewArchive(prepared.sha256, true),
    );
    if (preview.total !== size || preview.conflicts || preview.unavailable)
      throw new Error("Unexpected restore preview");
    const restored = await timed("commit", () =>
      target.restoreArchive(preview),
    );
    if (restored.inserted !== size || (await target.get(make(size).id)))
      throw new Error("Replacement mismatch");
    await estimate();
    const roundTrip = await timed("verifyReexport", () =>
      prepareArchive(target, "all"),
    );
    if (JSON.stringify(roundTrip.chunks) !== JSON.stringify(prepared.chunks))
      throw new Error("Restored chunk checksums differ");
    await discardArchive(target, "export");
    // A bounded sample exercises duplicate merge even at the largest source scale.
    const duplicate = await Progress.open(
      await indexedStore("offline-duplicate-" + crypto.randomUUID()),
    );
    try {
      const amount = Math.min(size, 1000);
      for (let n = 0; n < amount; n += 256)
        await duplicate.store.transaction(true, async (tx) => {
          for (let i = n; i < Math.min(amount, n + 256); i++)
            await tx.put(make(i));
        });
      const meta = await prepareArchive(duplicate, "all");
      const parts: Blob[] = [];
      for await (const part of archiveParts(duplicate, meta)) parts.push(part);
      await stageArchive(target, new Blob(parts));
      const plan = await timed("duplicatePreview", () =>
        target.previewArchive(meta.sha256, false),
      );
      const merged = await timed("duplicateMerge", () =>
        target.restoreArchive(plan),
      );
      if (merged.inserted !== 0 || merged.skipped !== amount)
        throw new Error("Duplicate merge mismatch");
      metric.duplicates = amount;
    } finally {
      duplicate.store.close();
    }
    await estimate();
    metric.restored = restored.inserted;
    metric.sampledPeakOriginBytes = Math.max(0, ...origins);
    metric.sampledStageDeltaBytes = Math.max(
      0,
      Math.max(0, ...origins) - Number(metric.originBeforeBytes ?? 0),
    );
    return metric;
  } finally {
    source.store.close();
    target.store.close();
  }
};
