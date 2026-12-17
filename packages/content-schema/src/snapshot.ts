import {
  audioFile,
  mediaFilename,
  rasterFile,
  type MediaFile,
} from "./media.ts";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  rmdir,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import { canonical, order, sha256 } from "./canonical.ts";
import {
  contentId,
  date,
  digest,
  identity,
  key,
  kinds,
  localeCode,
  models,
  recordSchema,
  releaseId,
  releaseSchema,
  sourceSchema,
  text,
  tombstoneSchema,
  type Registry,
} from "./model.ts";
import {
  publication,
  type PublicationAuthority,
  type PublicRecord,
} from "./publication.ts";

const maxShardBytes = 256 * 1024;
const shardPath = z.string().regex(/^shards\/[a-f0-9]{24}-[0-9]+\.json$/);
const scope = recordSchema.shape.scope;
const channel = releaseSchema.shape.channel;
const entry = z.strictObject({
  path: shardPath,
  kind: z.enum(kinds),
  locale: localeCode,
  scope,
  discipline: contentId.nullable(),
  bytes: z.number().int().positive().max(maxShardBytes),
  items: z.number().int().positive(),
  sha256: digest,
});
export const manifestSchema = z.strictObject({
  schemaVersion: z.literal(2),
  releaseId,
  asOf: date,
  channel,
  indexBy: z.tuple([
    z.literal("discipline"),
    z.literal("kind"),
    z.literal("locale"),
    z.literal("scope"),
  ]),
  files: z.array(entry),
  media: z.array(z.union([rasterFile, audioFile])).optional(),
});
const publicRecord = recordSchema
  .pick({
    id: true,
    revision: true,
    kind: true,
    title: true,
    locale: true,
    scope: true,
    targetLocale: true,
    supportLocale: true,
    changedOn: true,
    change: true,
    impact: true,
    relearn: true,
    disciplines: true,
    links: true,
    data: true,
  })
  .extend({
    fingerprint: digest,
    sources: z
      .array(
        sourceSchema
          .pick({ title: true, author: true, publisher: true, locator: true })
          .extend({
            license: text,
            attribution: text,
            publishedOn: date.optional(),
            accessedOn: date.optional(),
          }),
      )
      .min(1),
  });
const pointerSchema = z.strictObject({
  schemaVersion: z.literal(2),
  channel,
  active: releaseId.nullable(),
  withdrawals: z.array(tombstoneSchema),
  published: z.array(key.extend({ fingerprint: digest, projection: digest })),
});
type Pointer = z.infer<typeof pointerSchema>;

export function splitKey(record: PublicRecord) {
  return {
    discipline: [...record.disciplines].sort(order)[0] ?? null,
    kind: record.kind,
    locale: record.locale,
    scope: record.scope,
  };
}
function partitionKey(record: PublicRecord) {
  return sha256(canonical(splitKey(record)) + ":" + sha256(record.id)[0]).slice(
    0,
    24,
  );
}
function encoded(value: unknown) {
  return canonical(value) + "\n";
}
function parseCanonical(raw: Buffer) {
  const data: unknown = JSON.parse(raw.toString("utf8"));
  if (!raw.equals(Buffer.from(encoded(data))))
    throw new Error("Invalid canonical JSON");
  return data;
}

export async function checkedDirectory(path: string, create = false) {
  const target = resolve(path);
  if (create) {
    await checkedDirectory(dirname(target));
    await mkdir(target).catch((error: unknown) => {
      if (!hasCode(error, "EEXIST")) throw error;
    });
  }
  const info = await lstat(target);
  if (
    !info.isDirectory() ||
    info.isSymbolicLink() ||
    (await realpath(target)) !== target
  ) {
    throw new Error("Expected a real directory: " + target);
  }
  return target;
}

export async function checkedFile(path: string) {
  const target = resolve(path);
  const info = await lstat(target);
  if (
    !info.isFile() ||
    info.isSymbolicLink() ||
    info.nlink !== 1 ||
    (await realpath(target)) !== target
  ) {
    throw new Error("Expected a regular file: " + target);
  }
  return readFile(target);
}
function hasCode(error: unknown, code: string) {
  return error instanceof Error && "code" in error && error.code === code;
}

export type SnapshotShard = z.infer<typeof entry>;
export type SnapshotManifest = z.infer<typeof manifestSchema>;
type VisitShard = (file: SnapshotShard, records: PublicRecord[]) => void;

export async function readSnapshotShard(root: string, shard: SnapshotShard) {
  const file = entry.parse(shard);
  const raw = await checkedFile(join(root, file.path));
  if (raw.byteLength !== file.bytes || sha256(raw) !== file.sha256)
    throw new Error("Integrity mismatch: " + file.path);
  const items = z.array(publicRecord).parse(parseCanonical(raw));
  if (items.length !== file.items)
    throw new Error("Item count mismatch: " + file.path);
  for (const item of items) {
    models[item.kind].schema.parse(item.data);
    if (
      canonical(splitKey(item)) !==
        canonical({
          kind: file.kind,
          locale: file.locale,
          scope: file.scope,
          discipline: file.discipline,
        }) ||
      !file.path.startsWith("shards/" + partitionKey(item) + "-")
    ) {
      throw new Error("Mispartitioned record: " + identity(item));
    }
  }
  return items;
}

export async function verifySnapshot(path: string, visit?: VisitShard) {
  const root = await checkedDirectory(path);
  const rootEntries = (await readdir(root)).sort(order);
  const manifest = manifestSchema.parse(
    parseCanonical(await checkedFile(join(root, "manifest.json"))),
  );
  if (
    rootEntries.join(",") !==
    (manifest.media?.length
      ? "manifest.json,media,shards"
      : "manifest.json,shards")
  )
    throw new Error("Unexpected snapshot files");
  const media = new Map<string, MediaFile>();
  if (manifest.media?.length) {
    const folder = await checkedDirectory(join(root, "media"));
    const names = (await readdir(folder)).sort(order);
    const expected = manifest.media.map(mediaFilename);
    if (
      expected.length !== names.length ||
      expected.some((name, index) => name !== names[index])
    )
      throw new Error("Unexpected media manifest entry");
    for (const file of manifest.media) {
      const name = mediaFilename(file);
      await readMediaBytes(folder, file);
      media.set(name, file);
    }
  }
  const usedMedia = new Set<string>();
  const shards = await checkedDirectory(join(root, "shards"));
  const expected = manifest.files.map((file) => file.path);
  if (
    new Set(expected).size !== expected.length ||
    expected.some((file, index) => index > 0 && file < expected[index - 1]!)
  ) {
    throw new Error("Duplicate or unsorted shard in manifest");
  }
  const names = (await readdir(shards))
    .map((file) => "shards/" + file)
    .sort(order);
  if (
    names.length !== expected.length ||
    names.some((file, index) => file !== expected[index])
  )
    throw new Error("Missing or unexpected shards");
  const contents = new Map<string, Pointer["published"][number]>();
  const links: string[] = [];
  const disciplines = new Set<string>();
  for (const file of manifest.files) {
    const items = await readSnapshotShard(root, file);
    visit?.(file, items);
    for (const item of items) {
      if (contents.has(identity(item)))
        throw new Error("Duplicate record: " + identity(item));
      contents.set(identity(item), {
        id: item.id,
        revision: item.revision,
        fingerprint: item.fingerprint,
        projection: sha256(canonical(item)),
      });
      const asset = projectedMedia(item);
      if (asset) {
        const name = mediaFilename(asset);
        if (canonical(media.get(name) ?? null) !== canonical(asset))
          throw new Error("Missing media manifest entry: " + identity(item));
        usedMedia.add(name);
      }
      for (const link of item.links) links.push(identity(link.target));
      for (const id of item.disciplines) disciplines.add(id);
    }
  }
  if (usedMedia.size !== media.size)
    throw new Error("Unreferenced snapshot media");
  if (links.some((target) => !contents.has(target)))
    throw new Error("Snapshot references an absent revision");
  return { manifest, contents, disciplines };
}

async function withStore<T>(
  location: string,
  operation: (root: string) => Promise<T>,
) {
  const root = await checkedDirectory(location, true);
  const lock = join(root, ".lock");
  await mkdir(lock);
  try {
    return await operation(root);
  } finally {
    await rmdir(lock);
  }
}

function projectedMedia(record: PublicRecord) {
  if (record.kind === "image" && record.data.file !== undefined)
    return rasterFile.parse(record.data.file);
  if (record.kind === "audio" && record.data.file !== undefined)
    return audioFile.parse(record.data.file);
  return undefined;
}

export async function readMediaBytes(root: string, file: MediaFile) {
  const path = join(root, mediaFilename(file));
  // O_NOFOLLOW is unavailable on some hosts. Check the entry before opening
  // and verify that the open handle still identifies the same regular file.
  const before = await lstat(path, { bigint: true });
  if (
    !before.isFile() ||
    before.nlink !== 1n ||
    before.size !== BigInt(file.bytes)
  )
    throw new Error("Invalid media file size or type");
  const handle = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const info = await handle.stat({ bigint: true });
    const current = await lstat(path, { bigint: true });
    if (
      !info.isFile() ||
      !current.isFile() ||
      info.nlink !== 1n ||
      current.nlink !== 1n ||
      info.size !== before.size ||
      info.dev !== before.dev ||
      info.ino !== before.ino ||
      current.dev !== info.dev ||
      current.ino !== info.ino
    )
      throw new Error("Invalid media file size or type");
    const bytes = Buffer.alloc(file.bytes + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(
        bytes,
        offset,
        bytes.length - offset,
      );
      if (!bytesRead) break;
      offset += bytesRead;
    }
    const actual = bytes.subarray(0, offset);
    if (offset !== file.bytes || sha256(actual) !== file.sha256)
      throw new Error("Media integrity check failed");
    return actual;
  } finally {
    await handle.close();
  }
}

export async function stageRelease(
  location: string,
  registry: Registry,
  input: unknown,
  options: {
    timings?: { extractionMs?: number; buildMs?: number };
    authorized?: PublicationAuthority;
    readMedia?: (record: PublicRecord) => Promise<Buffer>;
    allowRecord?: (record: PublicRecord) => boolean;
  } = {},
) {
  const start = performance.now();
  const { timings, authorized, allowRecord } = options;
  const { release, records } = publication(registry, input, authorized);
  if (allowRecord && records.some((record) => !allowRecord(record)))
    throw new Error("Release contains a restricted record");
  if (timings) timings.extractionMs = performance.now() - start;
  const started = performance.now();
  const result = await withStore(location, async (root) => {
    const releases = await checkedDirectory(join(root, "releases"), true);
    const final = join(releases, release.id);
    const temporary = await mkdtemp(join(root, ".stage-"));
    try {
      await mkdir(join(temporary, "shards"));
      const manifest: z.infer<typeof manifestSchema> = {
        schemaVersion: 2,
        releaseId: release.id,
        asOf: release.asOf,
        channel: release.channel,
        indexBy: ["discipline", "kind", "locale", "scope"],
        files: [],
      };
      const files = new Map<string, MediaFile>();
      for (const record of records) {
        const file = projectedMedia(record);
        if (!file) continue;
        const name = mediaFilename(file);
        if (!options.readMedia)
          throw new Error("Missing verified media for " + identity(record));
        const data = await options.readMedia(record);
        if (data.length !== file.bytes || sha256(data) !== file.sha256)
          throw new Error("Media integrity check failed: " + identity(record));
        if (!files.has(name)) {
          if (!files.size) await mkdir(join(temporary, "media"));
          await writeFile(join(temporary, "media", name), data, { flag: "wx" });
          files.set(name, file);
        }
      }
      if (files.size)
        manifest.media = [...files]
          .sort(([a], [b]) => order(a, b))
          .map(([, file]) => file);
      const groups = new Map<string, PublicRecord[]>();
      for (const record of records) {
        const prefix = partitionKey(record);
        const group = groups.get(prefix) ?? [];
        group.push(record);
        groups.set(prefix, group);
      }
      for (const [prefix, group] of groups) {
        let page = 0;
        let chunks: string[] = [];
        let bytes = 3;
        async function flush() {
          if (!chunks.length) return;
          const path = "shards/" + prefix + "-" + page++ + ".json";
          const content = "[" + chunks.join(",") + "]\n";
          await writeFile(join(temporary, path), content, { flag: "wx" });
          manifest.files.push({
            ...splitKey(group[0]!),
            path,
            bytes,
            items: chunks.length,
            sha256: sha256(content),
          });
          chunks = [];
          bytes = 3;
        }
        for (const record of group) {
          const content = canonical(record);
          const size = Buffer.byteLength(content);
          if (size + 3 > maxShardBytes)
            throw new Error("Split an oversized record: " + identity(record));
          if (bytes + size + 1 > maxShardBytes) await flush();
          bytes += size + (chunks.length ? 1 : 0);
          chunks.push(content);
        }
        await flush();
      }
      manifest.files.sort((a, b) => order(a.path, b.path));
      await writeFile(join(temporary, "manifest.json"), encoded(manifest), {
        flag: "wx",
      });
      await verifySnapshot(temporary);
      // mkdir/rename are serialized per local store. Reusing an ID requires byte-identical output.
      const existing = await lstat(final).then(
        () => true,
        (error: unknown) => {
          if (hasCode(error, "ENOENT")) return false;
          throw error;
        },
      );
      if (existing) {
        if (
          canonical((await verifySnapshot(final)).manifest) !==
          canonical(manifest)
        )
          throw new Error("Release ID already exists with different contents");
      } else {
        await rename(temporary, final);
      }
      const receipt = join(root, ".release-" + release.id);
      const expected = sha256(encoded(manifest));
      const current = await checkedFile(receipt).then(
        (raw) => raw.toString("utf8"),
        (error: unknown) => {
          if (!hasCode(error, "ENOENT")) throw error;
        },
      );
      if (current !== undefined && current !== expected)
        throw new Error("Release receipt mismatch");
      if (current === undefined)
        await writeFile(receipt, expected, { flag: "wx", flush: true });
      return { manifest, path: final };
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  });
  if (timings) timings.buildMs = performance.now() - started;
  return result;
}

function withdrawalKey(item: z.infer<typeof tombstoneSchema>) {
  return item.revision === undefined
    ? item.id
    : identity({ id: item.id, revision: item.revision });
}
async function verifyStaged(
  root: string,
  releases: string,
  id: string,
  visit?: VisitShard,
) {
  const candidate = await verifySnapshot(join(releases, id), visit);
  const receipt = await checkedFile(join(root, ".release-" + id));
  if (receipt.toString("utf8") !== sha256(encoded(candidate.manifest)))
    throw new Error("Release receipt mismatch");
  return candidate;
}

export async function inspectStagedSnapshot(
  location: string,
  id: string,
  mode: "public" | "test",
) {
  releaseId.parse(id);
  const root = await checkedDirectory(location);
  const releases = await checkedDirectory(join(root, "releases"));
  const snapshot = await verifyStaged(root, releases, id);
  if (snapshot.manifest.releaseId !== id || snapshot.manifest.channel !== mode)
    throw new Error("Release identity or channel mismatch");
  return snapshot;
}

function blocked(
  { contents, disciplines }: Awaited<ReturnType<typeof verifySnapshot>>,
  withdrawals: Pointer["withdrawals"],
) {
  const set = new Set(withdrawals.map(withdrawalKey));
  return (
    [...contents].some(([id, item]) => set.has(id) || set.has(item.id)) ||
    [...disciplines].some((id) => set.has(id) || set.has(id + "@1"))
  );
}

async function readPointer(
  root: string,
  mode: "public" | "test",
): Promise<Pointer> {
  try {
    const pointer = pointerSchema.parse(
      parseCanonical(await checkedFile(join(root, "active.json"))),
    );
    if (pointer.channel !== mode) throw new Error("Store channel mismatch");
    if (
      new Set(pointer.published.map(identity)).size !==
        pointer.published.length ||
      new Set(pointer.withdrawals.map(withdrawalKey)).size !==
        pointer.withdrawals.length
    )
      throw new Error("Duplicate pointer entries");
    return pointer;
  } catch (error) {
    if (!hasCode(error, "ENOENT")) throw error;
    return {
      schemaVersion: 2,
      channel: mode,
      active: null,
      withdrawals: [],
      published: [],
    };
  }
}

async function writePointer(root: string, data: Pointer) {
  const temporary = join(root, ".active-" + randomUUID());
  try {
    await writeFile(temporary, encoded(data), { flag: "wx", flush: true });
    await rename(temporary, join(root, "active.json"));
  } finally {
    await rm(temporary, { force: true });
  }
}

async function applyWithdrawals(
  root: string,
  releases: string,
  pointer: Pointer,
  tombstones: Registry["tombstones"],
) {
  const withdrawals = new Map(
    pointer.withdrawals.map((item) => [withdrawalKey(item), item]),
  );
  for (const item of tombstones) withdrawals.set(withdrawalKey(item), item);
  const current = {
    ...pointer,
    withdrawals: [...withdrawals.values()].sort((a, b) =>
      order(withdrawalKey(a), withdrawalKey(b)),
    ),
  };
  if (canonical(current.withdrawals) === canonical(pointer.withdrawals))
    return current;
  if (current.active) {
    const verified = await verifyStaged(root, releases, current.active).catch(
      () => null,
    );
    if (!verified || blocked(verified, current.withdrawals))
      current.active = null;
  }
  await writePointer(root, current);
  return current;
}

export async function recordWithdrawals(
  location: string,
  tombstones: Registry["tombstones"],
  mode: "public" | "test",
) {
  return withStore(location, async (root) => {
    const pointer = await readPointer(root, mode);
    return applyWithdrawals(root, join(root, "releases"), pointer, tombstones);
  });
}

export async function deactivateRevision(
  location: string,
  target: z.infer<typeof key>,
  mode: "public" | "test",
) {
  return withStore(location, async (root) => {
    const pointer = await readPointer(root, mode);
    if (!pointer.active) return;
    const verified = await verifyStaged(
      root,
      join(root, "releases"),
      pointer.active,
    ).catch(() => null);
    if (!verified || verified.contents.has(identity(target)))
      await writePointer(root, { ...pointer, active: null });
  });
}

export async function activateRelease(
  location: string,
  id: string,
  registry: Registry,
  mode: "public" | "test" = "public",
) {
  releaseId.parse(id);
  return withStore(location, async (root) => {
    const releases = await checkedDirectory(join(root, "releases"));
    const pointer = await readPointer(root, mode);
    const current = await applyWithdrawals(
      root,
      releases,
      pointer,
      registry.tombstones,
    );
    const candidate = await verifyStaged(root, releases, id);
    if (
      candidate.manifest.releaseId !== id ||
      candidate.manifest.channel !== mode
    )
      throw new Error("Release identity or channel mismatch");
    if (blocked(candidate, current.withdrawals))
      throw new Error("Release contains withdrawn content");
    const published = new Map(
      current.published.map((item) => [identity(item), item]),
    );
    for (const [entryId, item] of candidate.contents) {
      const previous = published.get(entryId);
      if (
        previous &&
        (previous.fingerprint !== item.fingerprint ||
          previous.projection !== item.projection)
      ) {
        throw new Error(
          "Previously released revisions are immutable: " + entryId,
        );
      }
      published.set(entryId, item);
    }
    await writePointer(root, {
      ...current,
      active: id,
      published: [...published.values()].sort((a, b) =>
        order(identity(a), identity(b)),
      ),
    });
    return candidate.manifest;
  });
}

export async function inspectActiveSnapshot(
  location: string,
  mode: "public" | "test" = "public",
  visit?: VisitShard,
) {
  const root = await checkedDirectory(location);
  const pointer = await readPointer(root, mode);
  if (!pointer.active) return null;
  const releases = await checkedDirectory(join(root, "releases"));
  const snapshot = await verifyStaged(root, releases, pointer.active, visit);
  if (
    snapshot.manifest.releaseId !== pointer.active ||
    snapshot.manifest.channel !== mode ||
    blocked(snapshot, pointer.withdrawals)
  )
    throw new Error("Invalid active snapshot");
  return {
    manifest: snapshot.manifest,
    directory: join(releases, pointer.active),
    withdrawals: pointer.withdrawals,
  };
}

export async function activeSnapshot(
  location: string,
  mode: "public" | "test" = "public",
) {
  return (await inspectActiveSnapshot(location, mode))?.manifest ?? null;
}
