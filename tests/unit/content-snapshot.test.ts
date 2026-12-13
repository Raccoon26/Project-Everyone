import { afterEach, describe, expect, it } from "vitest";
import {
  mkdtemp,
  readFile,
  writeFile,
  unlink,
  rm,
  symlink,
  mkdir,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { canonical } from "../../packages/content-schema/src/canonical.ts";
import {
  activateRelease,
  activeSnapshot,
  stageRelease,
  verifySnapshot,
} from "../../packages/content-schema/src/snapshot.ts";
import { validateRegistry } from "../../packages/content-schema/src/validation.ts";
import { addBatch } from "../../tools/content-input.ts";
import {
  addRevision,
  concept,
  registry,
  reviewed,
  target,
  testRelease,
  unit,
} from "../fixtures/content-engine.ts";

const resources: string[] = [];
async function temp() {
  const directory = await mkdtemp(
    join(tmpdir(), "project-everyone-content-test-"),
  );
  resources.push(directory);
  return directory;
}
afterEach(async () => {
  for (const directory of resources.splice(0))
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
});
const data = () => validateRegistry(reviewed([concept, unit]));

describe("static snapshots", () => {
  it("produces deterministic, scoped, hashed shards and a separate test manifest", async () => {
    const store = await temp();
    const first = await stageRelease(store, data(), testRelease);
    const second = await stageRelease(store, data(), testRelease);
    expect(first).toEqual(second);
    expect(first.manifest.files).toHaveLength(2);
    expect(first.manifest.indexBy).toEqual([
      "discipline",
      "kind",
      "locale",
      "scope",
    ]);
    expect((await verifySnapshot(first.path)).contents.size).toBe(2);
    await expect(
      activateRelease(store, testRelease.id, data()),
    ).rejects.toThrow(/channel mismatch/);
    await expect(
      stageRelease(store, data(), { ...testRelease, id: "../outside" }),
    ).rejects.toThrow();
    await expect(
      stageRelease(store, data(), { ...testRelease, asOf: "2026-06-02" }),
    ).rejects.toThrow(/already exists/);
    const differentOrder = data();
    differentOrder.records.reverse();
    expect(await stageRelease(store, differentOrder, testRelease)).toEqual(
      first,
    );
  });

  it("rejects missing, modified, duplicate, unexpected and path-escaping snapshot data", async () => {
    const store = await temp();
    const snapshot = await stageRelease(store, data(), testRelease);
    const file = join(snapshot.path, snapshot.manifest.files[0]!.path);
    const bytes = await readFile(file);
    await writeFile(file, "[]\n");
    await expect(verifySnapshot(snapshot.path)).rejects.toThrow(
      /Integrity mismatch/,
    );
    await unlink(file);
    await expect(verifySnapshot(snapshot.path)).rejects.toThrow(/Missing/);
    await writeFile(file, bytes);
    const manifestPath = join(snapshot.path, "manifest.json");
    const manifest = snapshot.manifest;
    for (const manifestText of [
      canonical({
        ...manifest,
        files: [...manifest.files, manifest.files[0]],
      }) + "\n",
      canonical({
        ...manifest,
        files: [{ ...manifest.files[0], path: "shards/../../outside.json" }],
      }) + "\n",
      '{"schemaVersion":0,' + canonical(manifest).slice(1) + "\n",
      "{",
    ]) {
      await writeFile(manifestPath, manifestText);
      await expect(verifySnapshot(snapshot.path)).rejects.toThrow();
    }
    await writeFile(manifestPath, canonical(manifest) + "\n");
    await writeFile(join(snapshot.path, "draft.json"), "{}");
    await expect(verifySnapshot(snapshot.path)).rejects.toThrow(
      /Unexpected snapshot/,
    );
  });

  it("switches verified candidates atomically, rejects a damaged candidate and restores prior revisions", async () => {
    const store = await temp();
    const initial = data();
    await stageRelease(store, initial, testRelease);
    await activateRelease(store, testRelease.id, initial, "test");
    const next = validateRegistry(
      reviewed([concept, unit, addRevision(concept)]),
    );
    const invalid = { ...next, approvals: [] };
    await expect(
      stageRelease(store, invalid, { ...testRelease, id: "invalid" }),
    ).rejects.toThrow(/APPROVAL_MISSING/);
    expect((await activeSnapshot(store, "test"))?.releaseId).toBe(
      testRelease.id,
    );
    const later = await stageRelease(store, next, {
      ...testRelease,
      id: "next",
    });
    await activateRelease(store, "next", next, "test");
    expect((await activeSnapshot(store, "test"))?.releaseId).toBe("next");
    await activateRelease(store, testRelease.id, next, "test");
    await unlink(join(later.path, later.manifest.files[0]!.path));
    await expect(
      activateRelease(store, "next", next, "test"),
    ).rejects.toThrow();
    expect((await activeSnapshot(store, "test"))?.releaseId).toBe(
      testRelease.id,
    );
  });

  it("persists withdrawals across omitted tombstones and rejects reuse of a published exact key", async () => {
    const store = await temp();
    const initial = data();
    await stageRelease(store, initial, testRelease);
    await activateRelease(store, testRelease.id, initial, "test");
    const forged = validateRegistry(
      reviewed([{ ...concept, title: "Overwrite existing revision" }, unit]),
    );
    await stageRelease(store, forged, { ...testRelease, id: "forged" });
    await expect(
      activateRelease(store, "forged", forged, "test"),
    ).rejects.toThrow(/immutable/);
    const updated = validateRegistry({
      ...registry(),
      tombstones: [
        { id: concept.id, revision: 1, on: "2026-05-01", reason: "rights" },
      ],
    });
    await expect(
      activateRelease(store, testRelease.id, updated, "test"),
    ).rejects.toThrow(/withdrawn/);
    expect(await activeSnapshot(store, "test")).toBeNull();
    await expect(
      activateRelease(store, testRelease.id, initial, "test"),
    ).rejects.toThrow(/withdrawn/);
    expect(
      JSON.parse(await readFile(join(store, "active.json"), "utf8"))
        .withdrawals,
    ).toHaveLength(1);
  });

  it("excludes archived data, listings, reviewer identifiers and test records from public artifacts", async () => {
    const store = await temp();
    const initial = data();
    initial.records.push({
      ...concept,
      id: "concept:private-fixture",
      state: "ARCHIVED",
    });
    const snapshot = await stageRelease(store, initial, {
      ...testRelease,
      channel: "public",
    });
    expect(snapshot.manifest.files).toEqual([]);
    expect((await verifySnapshot(snapshot.path)).contents.size).toBe(0);
    expect(
      await readFile(join(snapshot.path, "manifest.json"), "utf8"),
    ).not.toMatch(/test-reviewer|private-fixture|test-publisher/);
  });
});

describe("batch registration", () => {
  it("validates the batch together and reports the exact file without mutating the existing registry", async () => {
    const directory = await temp();
    const existing = registry();
    await writeFile(join(directory, "a-unit.json"), JSON.stringify([unit]));
    await expect(addBatch(existing, directory)).rejects.toMatchObject({
      issues: [
        expect.objectContaining({
          code: "MISSING_REFERENCE",
          id: unit.id,
          revision: 1,
          field: "links.0",
          file: join(directory, "a-unit.json"),
        }),
      ],
    });
    expect(existing.records).toEqual([]);
    await writeFile(
      join(directory, "b-concept.json"),
      JSON.stringify([concept]),
    );
    expect((await addBatch(existing, directory)).records.map(target)).toEqual([
      target(unit),
      target(concept),
    ]);
  });

  it("rejects links in filesystem inputs and output directories", async () => {
    const directory = await temp();
    const actual = join(directory, "actual");
    const linked = join(directory, "linked");
    await mkdir(actual);
    await symlink(
      actual,
      linked,
      process.platform === "win32" ? "junction" : "dir",
    );
    await expect(addBatch(registry(), linked)).rejects.toThrow(
      /real directory/,
    );
    await expect(stageRelease(linked, data(), testRelease)).rejects.toThrow(
      /real directory/,
    );
  });
});
