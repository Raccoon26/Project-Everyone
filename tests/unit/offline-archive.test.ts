import { describe, expect, it } from "vitest";
import {
  archiveParts,
  discardArchive,
  pendingArchive,
  prepareArchive,
  readArchive,
  stageArchive,
} from "../../packages/progress-engine/src/backup-archive.ts";
import {
  exportBackup,
  inspectBackup,
} from "../../packages/progress-engine/src/backup.ts";
import { stamp, type Row } from "../../packages/progress-engine/src/model.ts";
import {
  Conflict,
  Progress,
} from "../../packages/progress-engine/src/progress.ts";
import { memoryStore } from "../../packages/progress-engine/src/store.ts";

const at = Date.UTC(2026, 4, 15);
const note = (n: number, title = "Study note"): Row => ({
  ...stamp({ discipline: "discipline:01" }, at, "UTC"),
  id: "note:" + String(n).padStart(8, "0"),
  kind: "note",
  title,
  body: "A synthetic note.",
  tags: [],
  created: at,
});
async function seed(rows: Row[]) {
  const engine = await Progress.open(memoryStore());
  await engine.importRows(rows, false);
  return engine;
}
async function archive(engine: Progress) {
  const manifest = await prepareArchive(engine, "all");
  const parts: Blob[] = [];
  for await (const part of archiveParts(engine, manifest)) parts.push(part);
  return { manifest, file: new Blob(parts) };
}

describe("DEV-15 partitioned local backup", () => {
  it("resumes durable export and import checkpoints and verifies all restored IDs", async () => {
    const records = Array.from({ length: 600 }, (_, n) => note(n));
    const source = await seed(records);
    const stop = new AbortController();
    await expect(
      prepareArchive(source, "all", stop.signal, ({ rows }) => {
        if (rows >= 256) stop.abort();
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect((await pendingArchive(source))?.rows).toBe(256);
    const { manifest, file } = await archive(source);
    expect(manifest.chunks.map((chunk) => chunk.rows)).toEqual([256, 256, 88]);
    expect((await readArchive(file)).manifest).toEqual(manifest);
    const target = await seed([]);
    const interrupted = new AbortController();
    await expect(
      stageArchive(target, file, interrupted.signal, ({ rows }) => {
        if (rows >= 256) interrupted.abort();
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(await target.snapshot()).toEqual([]);
    const checkpoints: number[] = [];
    await stageArchive(target, file, undefined, ({ rows }) =>
      checkpoints.push(rows),
    );
    expect(checkpoints[0]).toBe(256);
    const plan = await target.previewArchive(manifest.sha256, false);
    expect(plan).toMatchObject({
      total: 600,
      conflicts: 0,
      duplicates: 0,
      unavailable: 0,
    });
    expect(await target.restoreArchive(plan)).toEqual({
      inserted: 600,
      skipped: 0,
    });
    const actual = await target.snapshot();
    expect(actual.map((entry) => entry.id).sort()).toEqual(
      records.map((entry) => entry.id),
    );
    const second = await archive(target);
    expect(second.manifest.chunks).toEqual(manifest.chunks);
    await stageArchive(target, file);
    const duplicate = await target.previewArchive(manifest.sha256, false);
    expect(duplicate.duplicates).toBe(600);
    expect(await target.restoreArchive(duplicate)).toEqual({
      inserted: 0,
      skipped: 600,
    });
  });

  it("rejects bad checksums, incomplete files and the original output is still valid", async () => {
    const source = await seed([note(1), note(2)]);
    const { file, manifest } = await archive(source);
    const parsed = await readArchive(file);
    const bad = new Blob([
      file.slice(0, parsed.offset),
      new Uint8Array([42]),
      file.slice(parsed.offset + 1),
    ]);
    const target = await seed([note(3)]);
    await expect(stageArchive(target, bad)).rejects.toThrow(
      "checksum mismatch: 1",
    );
    expect((await target.snapshot()).map((item) => item.id)).toEqual([
      note(3).id,
    ]);
    await expect(readArchive(file.slice(0, -1))).rejects.toThrow(
      "size or record count",
    );
    await expect(readArchive(new Blob(["invalid"]))).rejects.toThrow(
      "Invalid backup file size",
    );
    await stageArchive(target, file);
    expect((await target.previewArchive(manifest.sha256, false)).total).toBe(2);
  });

  it("fences stale previews and aborts a replacement without deleting existing learning", async () => {
    const source = await seed(Array.from({ length: 330 }, (_, n) => note(n)));
    const { file, manifest } = await archive(source);
    const original = note(500);
    const target = await seed([original]);
    await stageArchive(target, file);
    const stale = await target.previewArchive(manifest.sha256, true);
    await target.importRows([note(501)], false);
    await expect(target.restoreArchive(stale)).rejects.toBeInstanceOf(Conflict);
    const plan = await target.previewArchive(manifest.sha256, true);
    const stop = new AbortController();
    await expect(
      target.restoreArchive(plan, stop.signal, () => stop.abort()),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect((await target.snapshot()).map((item) => item.id).sort()).toEqual([
      original.id,
      note(501).id,
    ]);
    expect(await target.restoreArchive(plan)).toEqual({
      inserted: 330,
      skipped: 0,
    });
    expect(await target.get(original.id)).toBeUndefined();
  });

  it("preserves a later staged tombstone during multi-chunk replacement", async () => {
    const source = await seed(Array.from({ length: 300 }, (_, n) => note(n)));
    const removed = note(0).id;
    const tombstone: Row = {
      ...stamp({}, at, "UTC"),
      id: "t:" + removed,
      kind: "tombstone",
      removed,
      generation: crypto.randomUUID(),
    };
    // Simulate a valid archive containing both a stale row and a later deletion.
    await source.store.transaction(true, (tx) => tx.put(tombstone));
    const { file, manifest } = await archive(source);
    expect(manifest.chunks.length).toBeGreaterThan(1);
    const target = await seed([note(0, "Old device copy"), note(999)]);
    await stageArchive(target, file);
    const plan = await target.previewArchive(manifest.sha256, true);
    expect(plan).toMatchObject({ total: 301, duplicates: 1, conflicts: 0 });
    await expect(target.restoreArchive(plan)).resolves.toEqual({
      inserted: 300,
      skipped: 1,
    });
    expect(await target.get(removed)).toBeUndefined();
    expect(await target.get(tombstone.id)).toEqual(tombstone);
    expect(await target.get(note(999).id)).toBeUndefined();
    expect(await target.get(note(299).id)).toEqual(note(299));
  });

  it("keeps opposing local edits, reports missing references and preserves JSONL v1 compatibility", async () => {
    const fileWithConflict = await archive(
      await seed([note(32, "another revision")]),
    );
    const target = await seed([note(32)]);
    await stageArchive(target, fileWithConflict.file);
    const conflict = await target.previewArchive(
      fileWithConflict.manifest.sha256,
      false,
    );
    expect(conflict.conflicts).toBe(1);
    await expect(target.restoreArchive(conflict)).rejects.toBeInstanceOf(
      Conflict,
    );
    expect(await target.get(note(32).id)).toEqual(note(32));
    await discardArchive(target, "restore");
    const invalid: Row = {
      ...stamp({}, at, "UTC"),
      kind: "study-task",
      id: "task:1",
      plan: "plan:missing",
      source: "manual",
      title: "Task",
      activity: "read",
      scheduled: "2026-05-15",
      minutes: 1,
      priority: 1,
      prerequisites: [],
      locked: false,
    };
    const source = await seed([]);
    await source.store.transaction(true, (tx) => tx.put(invalid));
    const { file, manifest } = await archive(source);
    await stageArchive(target, file);
    const preview = await target.previewArchive(manifest.sha256, false);
    expect(preview.unavailable).toBe(1);
    expect(preview.examples).toEqual([invalid.id]);
    const legacy = await inspectBackup(new Blob([await exportBackup(target)]));
    expect(legacy.header.version).toBe(1);
    expect(legacy.records).toEqual([note(32)]);
  });

  it("invalidates an interrupted export if the source changes and starts over safely", async () => {
    const source = await seed(Array.from({ length: 300 }, (_, n) => note(n)));
    const signal = new AbortController();
    await expect(
      prepareArchive(source, "personal", signal.signal, () => signal.abort()),
    ).rejects.toMatchObject({ name: "AbortError" });
    await source.importRows([note(900)], false);
    await expect(prepareArchive(source, "personal")).rejects.toBeInstanceOf(
      Conflict,
    );
    await discardArchive(source, "export");
    expect((await prepareArchive(source, "personal")).rows).toBe(301);
  });

  it("only permits merging a scoped backup and leaves unrelated records intact", async () => {
    const source = await seed([note(42)]);
    const prepared = await prepareArchive(source, "personal");
    const parts: Blob[] = [];
    for await (const part of archiveParts(source, prepared)) parts.push(part);
    const target = await seed([note(64)]);
    await stageArchive(target, new Blob(parts));
    await expect(
      target.previewArchive(prepared.sha256, true),
    ).rejects.toBeInstanceOf(Conflict);
    const plan = await target.previewArchive(prepared.sha256, false);
    await expect(target.restoreArchive(plan)).resolves.toEqual({
      inserted: 1,
      skipped: 0,
    });
    expect(await target.get(note(64).id)).toEqual(note(64));
  });
});
