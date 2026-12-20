import {
  mkdir,
  readFile,
  readdir,
  rename,
  rmdir,
  stat,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { sha256 } from "../packages/content-schema/src/canonical.ts";
import {
  bucketFor,
  logicalPath,
  manifestOf,
  memberRef,
  objectLimit,
  packLimit,
  pointerOf,
  type Member,
  type ObjectRef,
  type PackedManifest,
  type PackedPointer,
} from "../packages/content-schema/src/packed-assets.ts";
import { assessStaticBudget } from "./usage-model.ts";

type Asset = { path: string; bytes: Uint8Array };
export type PackingOptions = {
  targetBytes?: number;
  separateFamilies?: boolean;
};
function targetBytes(options: PackingOptions) {
  const target = options.targetBytes ?? packLimit;
  if (!Number.isSafeInteger(target) || target < 1 || target > objectLimit)
    throw new RangeError("Invalid pack target size");
  return target;
}
const family = (path: string) => path.split("/")[1];
const json = (item: unknown) => Buffer.from(JSON.stringify(item));
const key = (ref: ObjectRef) => ref.sha256 + ".bin";
const describe = (bytes: Uint8Array): ObjectRef => ({
  sha256: sha256(bytes),
  bytes: bytes.length,
});

export async function estimatePacking(
  entries: { path: string; bytes: number }[],
  prefixDigits: 1 | 2 = 2,
  options: PackingOptions = {},
) {
  const target = targetBytes(options);
  const groups = new Map<string, typeof entries>();
  for (const asset of [...entries].sort((a, b) =>
    a.path.localeCompare(b.path, "en"),
  )) {
    if (
      !logicalPath(asset.path) ||
      !Number.isSafeInteger(asset.bytes) ||
      asset.bytes < 1 ||
      asset.bytes > objectLimit
    )
      throw new Error("Invalid candidate asset");
    // Node-side hash avoids millions of Web Crypto promises for a sizing run.
    const id = sha256(Buffer.from(asset.path)).slice(0, prefixDigits);
    const group = groups.get(id) ?? [];
    group.push(asset);
    groups.set(id, group);
  }
  let packs = 0,
    bytes = 0,
    max = 0,
    indexBytes = 0,
    maxIndexBytes = 0;
  const dummy = "0".repeat(64);
  for (const group of groups.values()) {
    let current = 0,
      directoryBytes = 2,
      pending: typeof entries = [];
    const flush = () => {
      if (!pending.length) return;
      packs++;
      max = Math.max(max, current);
      let offset = 0;
      for (const asset of pending) {
        directoryBytes +=
          Buffer.byteLength(JSON.stringify(asset.path)) +
          1 +
          Buffer.byteLength(
            JSON.stringify({
              sha256: dummy,
              bytes: asset.bytes,
              pack: { sha256: dummy, bytes: current },
              offset,
            }),
          ) +
          1;
        offset += asset.bytes;
      }
      pending = [];
      current = 0;
    };
    for (const asset of group) {
      if (
        current &&
        (current + asset.bytes > target ||
          (options.separateFamilies &&
            family(pending[0]!.path) !== family(asset.path)))
      )
        flush();
      current += asset.bytes;
      bytes += asset.bytes;
      pending.push(asset);
    }
    flush();
    directoryBytes--;
    indexBytes += directoryBytes;
    maxIndexBytes = Math.max(maxIndexBytes, directoryBytes);
  }
  return {
    assets: entries.length,
    packs,
    buckets: groups.size,
    packedFiles: packs + groups.size + 2,
    bytes,
    maxPackBytes: max,
    indexBytes,
    maxIndexBytes,
  };
}

async function put(root: string, bytes: Uint8Array) {
  const ref = describe(bytes);
  if (!ref.bytes || ref.bytes > objectLimit)
    throw new Error("Packed object size outside Free asset limit");
  const path = join(root, "objects", key(ref));
  try {
    await writeFile(path, bytes, { flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    await checked(root, ref);
  }
  return ref;
}
async function checked(root: string, ref: ObjectRef) {
  const bytes = await readFile(join(root, "objects", key(ref)));
  if (bytes.length !== ref.bytes || sha256(bytes) !== ref.sha256)
    throw new Error("Packed object integrity mismatch");
  return bytes;
}
const parsed = (bytes: Uint8Array) =>
  JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes),
  ) as unknown;

export async function stagePacked(
  root: string,
  release: string,
  assets: Asset[],
  prefixDigits: 1 | 2 = 2,
  options: PackingOptions = {},
) {
  const target = targetBytes(options);
  const sorted = [...assets].sort((a, b) => a.path.localeCompare(b.path, "en"));
  if (new Set(sorted.map(({ path }) => path)).size !== sorted.length)
    throw new Error("Duplicate packed paths");
  const planned = await estimatePacking(
    sorted.map(({ path, bytes }) => ({ path, bytes: bytes.length })),
    prefixDigits,
    options,
  );
  if (
    !assessStaticBudget(
      planned.packedFiles,
      Math.max(planned.maxPackBytes, planned.maxIndexBytes),
    ).fits
  )
    throw new Error("Packed candidate exceeds static Free budget");
  await mkdir(join(root, "objects"), { recursive: true });
  const groups = new Map<string, Asset[]>();
  for (const asset of sorted) {
    const id = await bucketFor(asset.path, prefixDigits);
    const group = groups.get(id) ?? [];
    group.push(asset);
    groups.set(id, group);
  }
  const buckets: PackedManifest["buckets"] = {};
  for (const [id, group] of groups) {
    const index: Record<string, Member> = {};
    let pending: Asset[] = [],
      length = 0;
    async function flush() {
      if (!pending.length) return;
      const pack = await put(
        root,
        Buffer.concat(
          pending.map(({ bytes }) => bytes),
          length,
        ),
      );
      let offset = 0;
      for (const item of pending) {
        index[item.path] = { ...describe(item.bytes), pack, offset };
        offset += item.bytes.length;
      }
      pending = [];
      length = 0;
    }
    for (const asset of group) {
      if (
        length &&
        (length + asset.bytes.length > target ||
          (options.separateFamilies &&
            family(pending[0]!.path) !== family(asset.path)))
      )
        await flush();
      pending.push(asset);
      length += asset.bytes.length;
    }
    await flush();
    buckets[id] = await put(root, json(index));
  }
  const manifest: PackedManifest = {
    version: 1,
    channel: "test",
    release,
    prefixDigits,
    buckets,
  };
  const pointer = pointerOf({
    version: 1,
    channel: "test",
    release,
    manifest: await put(root, json(manifest)),
    withdrawn: [],
  });
  await verifyPacked(root, pointer);
  return pointer;
}

export async function verifyPacked(root: string, pointer: PackedPointer) {
  pointerOf(pointer);
  const manifest = manifestOf(
    parsed(await checked(root, pointer.manifest)),
    pointer,
  );
  const seen = new Set<string>(),
    refs = new Map<string, ObjectRef>();
  const withdrawn = new Set(pointer.withdrawn);
  refs.set(pointer.manifest.sha256, pointer.manifest);
  for (const [id, bucket] of Object.entries(manifest.buckets)) {
    refs.set(bucket.sha256, bucket);
    const index = parsed(await checked(root, bucket)) as Record<
      string,
      unknown
    >;
    if (!index || typeof index !== "object" || Array.isArray(index))
      throw new Error("Invalid packed directory");
    const packs = new Map<string, Uint8Array>();
    const coverage = new Map<string, { start: number; end: number }[]>();
    for (const [path, member] of Object.entries(index)) {
      if (
        !logicalPath(path) ||
        (await bucketFor(path, manifest.prefixDigits)) !== id ||
        seen.has(path) ||
        !memberRef(member) ||
        withdrawn.has(member.sha256)
      )
        throw new Error("Invalid, duplicate or withdrawn packed asset");
      seen.add(path);
      refs.set(member.pack.sha256, member.pack);
      let pack = packs.get(member.pack.sha256);
      if (!pack) {
        pack = await checked(root, member.pack);
        packs.set(member.pack.sha256, pack);
      }
      if (pack.length !== member.pack.bytes)
        throw new Error("Packed object size mismatch");
      if (
        sha256(pack.subarray(member.offset, member.offset + member.bytes)) !==
        member.sha256
      )
        throw new Error("Packed member digest mismatch");
      const intervals = coverage.get(member.pack.sha256) ?? [];
      intervals.push({
        start: member.offset,
        end: member.offset + member.bytes,
      });
      coverage.set(member.pack.sha256, intervals);
    }
    for (const [identity, intervals] of coverage) {
      let end = 0;
      for (const interval of intervals.sort((a, b) => a.start - b.start)) {
        if (interval.start !== end)
          throw new Error(
            "Packed object contains overlapping or unlisted bytes",
          );
        end = interval.end;
      }
      if (end !== packs.get(identity)!.length)
        throw new Error("Packed object contains unlisted bytes");
    }
  }
  return {
    assets: seen.size,
    files: refs.size + 1,
    bytes:
      [...refs.values()].reduce((sum, item) => sum + item.bytes, 0) +
      json(pointer).length,
    max: Math.max(
      json(pointer).length,
      ...[...refs.values()].map((ref) => ref.bytes),
    ),
    objectIds: [...refs.keys()],
  };
}

export async function activePackedObjects(root: string, raw: Uint8Array) {
  const pointer = pointerOf(parsed(raw));
  return new Set((await verifyPacked(root, pointer)).objectIds);
}

export async function activatePacked(
  root: string,
  candidate: PackedPointer,
  withdrawn: string[] = [],
  shellFiles = 0,
) {
  const lock = join(root, ".activate-lock");
  await mkdir(lock);
  try {
    const previous = await readFile(join(root, "active.json")).then(
      (bytes) => pointerOf(parsed(bytes)),
      (error) => {
        if (error.code !== "ENOENT") throw error;
        return undefined;
      },
    );
    const next = pointerOf({
      ...candidate,
      withdrawn: [
        ...new Set([
          ...(previous?.withdrawn ?? []),
          ...candidate.withdrawn,
          ...withdrawn,
        ]),
      ].sort(),
    });
    const metrics = await verifyPacked(root, next);
    const files = await readdir(join(root, "objects"));
    const sizes = await Promise.all(
      files.map((name) =>
        stat(join(root, "objects", name)).then((item) => item.size),
      ),
    );
    if (
      !assessStaticBudget(
        shellFiles + files.length + 1,
        Math.max(metrics.max, ...sizes),
      ).fits
    )
      throw new Error("Packed activation exceeds static Free budget");
    const temporary = join(root, `active-${randomUUID()}.tmp`);
    await writeFile(temporary, json(next), { flag: "wx", flush: true });
    await rename(temporary, join(root, "active.json"));
    return metrics;
  } finally {
    await rmdir(lock);
  }
}
