import { afterEach, expect, it } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sha256 } from "../../packages/content-schema/src/canonical.ts";
import {
  PackedReader,
  packedRoot,
  pointerOf,
} from "../../packages/content-schema/src/packed-assets.ts";
import {
  activatePacked,
  stagePacked,
  verifyPacked,
} from "../../tools/packed-release.ts";
const dirs: string[] = [];
afterEach(async () => {
  for (const root of dirs.splice(0))
    await rm(root, { recursive: true, force: true });
});
const path = "/question-bank/items/1/";
const asset = (path: string, text: string) => ({
  path,
  bytes: Buffer.from(text),
});
const open = (root: string) =>
  new PackedReader(
    async (name) =>
      new Uint8Array(await readFile(join(root, name.slice(packedRoot.length)))),
  );
it("pins exact local packed releases, updates bytes, allows safe rollback and blocks withdrawn rollback", async () => {
  const root = await mkdtemp(join(tmpdir(), "packed-beta-"));
  dirs.push(root);
  const first = asset(path, "Synthetic original revision");
  const shared = asset("/search-data/catalog.json", "Synthetic stable index");
  const a = await stagePacked(root, "first", [first, shared]);
  await activatePacked(root, a);
  const old = open(root);
  expect(new TextDecoder().decode(await old.get(path, 100))).toBe(
    "Synthetic original revision",
  );
  const b = await stagePacked(root, "second", [
    asset(path, "Synthetic next revision"),
    shared,
  ]);
  await activatePacked(root, b);
  expect(new TextDecoder().decode(await open(root).get(path, 100))).toBe(
    "Synthetic next revision",
  );
  expect(new TextDecoder().decode(await old.get(path, 100))).toBe(
    "Synthetic original revision",
  );
  await activatePacked(root, a);
  expect(new TextDecoder().decode(await open(root).get(path, 100))).toBe(
    "Synthetic original revision",
  );
  await activatePacked(root, b, [sha256(first.bytes)]);
  await expect(activatePacked(root, a)).rejects.toThrow(/withdrawn/u);
  expect(
    pointerOf(JSON.parse(await readFile(join(root, "active.json"), "utf8")))
      .release,
  ).toBe("second");
  await expect(open(root).get(path, 1)).rejects.toThrow();
  await expect(open(root).get("/../../account", 100)).rejects.toThrow();
  await expect(activatePacked(root, b, [], 20000)).rejects.toThrow(/budget/u);
  await expect(stagePacked(root, "third", [shared, shared])).rejects.toThrow(
    /Duplicate/u,
  );
  const bytes = Buffer.from("tamper");
  await writeFile(join(root, "objects", b.manifest.sha256 + ".bin"), bytes);
  await expect(verifyPacked(root, b)).rejects.toThrow(/integrity/u);
  await expect(open(root).get(path, 100)).rejects.toThrow(/integrity/u);
});
