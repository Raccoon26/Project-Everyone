import {
  contentId,
  date,
  digest,
  identity,
  key,
  localeCode,
  releaseId,
  revision,
} from "../../content-schema/src/model.ts";
import {
  edgePageSize,
  nodeKinds,
  nodePageSize,
  relationTypes,
  type GraphIndex,
  type GraphNode,
  type GraphReader,
  type Relation,
} from "./graph.ts";

type FileInfo = { sha256: string; bytes: number };
type Manifest = {
  version: 1;
  release: string;
  channel: "test" | "public";
  count: number;
  buckets: number;
  directories: Record<string, FileInfo>;
};
type Entry = [string, unknown];
const maxFiles = 1 << 20;
const maxBytes = 4 * 1024 * 1024;
const directorySize = 96;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const bytes = (value: unknown) => encoder.encode(JSON.stringify(value));
const nKey = (id: string, rev: number) => "node/" + id + "@" + rev;
const aKey = (id: string, rev: number, page: number) =>
  "edge/" + id + "@" + rev + "/" + page;
const lKey = (group: string, page: number) => "list/" + group + "/" + page;

function partition(key: string, buckets: number) {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++)
    hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
  return String((hash >>> 0) % buckets);
}

export async function packGraph(
  graph: GraphIndex,
  channel: Manifest["channel"],
  write: (name: string, data: Uint8Array) => Promise<void>,
  hash: (data: Uint8Array) => string,
) {
  const buckets = Math.min(
    maxFiles,
    Math.max(1, Math.ceil(graph.exact.size / 40)),
  );
  const chunks = new Map<string, Entry[]>();
  function enter(name: string, value: unknown) {
    const bucket = partition(name, buckets);
    const items = chunks.get(bucket);
    if (items) items.push([name, value]);
    else chunks.set(bucket, [[name, value]]);
  }
  for (const node of graph.exact.values()) {
    enter(nKey(node.id, node.revision), node);
    const edges = graph.adjacency.get(identity(node)) ?? [];
    for (let start = 0; start < edges.length; start += edgePageSize)
      enter(aKey(node.id, node.revision, start / edgePageSize), {
        items: edges.slice(start, start + edgePageSize),
        more: start + edgePageSize < edges.length,
      });
  }
  for (const [id, node] of graph.active) enter("current/" + id, node.revision);
  for (const [group, keys] of graph.groups)
    for (let start = 0; start < keys.length; start += nodePageSize)
      enter(lKey(group, start / nodePageSize), {
        items: keys.slice(start, start + nodePageSize),
        more: start + nodePageSize < keys.length,
      });
  const grouped = new Map<number, Record<string, FileInfo>>();
  let largest = 0;
  let total = 0;
  for (const [name, entries] of chunks) {
    const data = bytes(entries);
    if (data.length > maxBytes)
      throw new Error("Knowledge index shard exceeds transfer budget");
    largest = Math.max(largest, data.length);
    total += data.length;
    const folder = Math.floor(Number(name) / directorySize);
    let directory = grouped.get(folder);
    if (!directory) {
      directory = {};
      grouped.set(folder, directory);
    }
    directory[name] = { sha256: hash(data), bytes: data.length };
    await write("part-" + name + ".json", data);
  }
  const directories: Record<string, FileInfo> = {};
  for (const [folder, index] of grouped) {
    const data = bytes(index);
    directories[folder] = { sha256: hash(data), bytes: data.length };
    total += data.length;
    await write("directory-" + folder + ".json", data);
  }
  const manifest: Manifest = {
    version: 1,
    release: graph.release,
    channel,
    count: graph.exact.size,
    buckets,
    directories,
  };
  const root = bytes(manifest);
  if (root.length > maxBytes)
    throw new Error("Knowledge manifest exceeds transfer budget");
  await write("manifest.json", root);
  return {
    files: chunks.size + grouped.size + 1,
    largest,
    bytes: total + root.length,
    manifestHash: hash(root),
  };
}

const error = () => new Error("Invalid knowledge index");
function object(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw error();
  return input as Record<string, unknown>;
}
function str(input: unknown, max: number) {
  if (typeof input !== "string" || !input.length || input.length > max)
    throw error();
  return input;
}
function sized(input: unknown, max: number) {
  if (
    typeof input !== "number" ||
    !Number.isInteger(input) ||
    input < 0 ||
    input > max
  )
    throw error();
  return input;
}
function optionalDate(input: unknown) {
  if (input !== undefined) date.parse(input);
}
function scopeValid(input: unknown) {
  const scope = object(input);
  if (scope.kind === "international") return;
  if (typeof scope.country !== "string" || !/^[A-Z]{2}$/.test(scope.country))
    throw error();
  if (scope.kind === "country") return;
  if (
    scope.kind !== "subdivision" ||
    typeof scope.subdivision !== "string" ||
    !/^[A-Z]{2}-[A-Z0-9]{1,3}$/.test(scope.subdivision) ||
    !scope.subdivision.startsWith(scope.country + "-")
  )
    throw error();
}
function validNode(input: unknown, id: string, rev: number): GraphNode {
  const value = object(input);
  if (
    value.id !== id ||
    value.revision !== rev ||
    !nodeKinds.some((kind) => kind === value.kind)
  )
    throw error();
  str(value.title, 400);
  localeCode.parse(value.locale);
  scopeValid(value.scope);
  if (value.level !== undefined) sized(value.level, 9);
  if (value.summary !== undefined) str(value.summary, 800);
  if (
    value.href !== undefined &&
    !/^\/(?:concepts\/[a-z0-9-]+\/revisions\/[1-9][0-9]*|courses\/[a-z0-9-]+\/(?:textbook|units\/[a-z0-9-]+\/revisions\/[1-9][0-9]*))\/$/.test(
      str(value.href, 500),
    )
  )
    throw error();
  if (
    !Array.isArray(value.disciplines) ||
    value.disciplines.some((id) => !contentId.safeParse(id).success)
  )
    throw error();
  for (const [locale, title] of Object.entries(object(value.translations))) {
    localeCode.parse(locale);
    str(title, 400);
  }
  if (value.dates !== undefined) {
    const dates = object(value.dates);
    optionalDate(dates.effectiveFrom);
    optionalDate(dates.effectiveUntil);
    optionalDate(dates.reviewBy);
  }
  if (value.unavailable !== undefined && value.unavailable !== true)
    throw error();
  if (value.order !== undefined) sized(value.order, Number.MAX_SAFE_INTEGER);
  if (value.year !== undefined && sized(value.year, 9999) < 1000) throw error();
  if (value.levelCode !== undefined) str(value.levelCode, 400);
  if (value.period !== undefined) str(value.period, 400);
  if (
    value.impact !== undefined &&
    !["none", "relearn", "reassess"].some((item) => item === value.impact)
  )
    throw error();
  return value as unknown as GraphNode;
}

function relation(input: unknown, owner: string): Relation {
  const edge = object(input);
  const source = key.parse(edge.source);
  const target = key.parse(edge.target);
  if (
    !relationTypes.some((type) => type === edge.type) ||
    identity(source) === identity(target) ||
    (owner !== identity(source) && owner !== identity(target))
  )
    throw error();
  if (edge.record !== undefined) key.parse(edge.record);
  if (edge.reason !== undefined) str(edge.reason, 400);
  if (edge.scope !== undefined) scopeValid(edge.scope);
  if (edge.curriculum !== undefined) key.parse(edge.curriculum);
  if (
    edge.direction !== undefined &&
    (edge.direction !== "both" ||
      !["related", "shared", "alternative"].some((type) => type === edge.type))
  )
    throw error();
  if (edge.anyOf !== undefined) {
    str(edge.anyOf, 64);
    if (edge.type !== "required") throw error();
  }
  if (edge.pathway !== undefined) str(edge.pathway, 64);
  if (edge.order !== undefined) sized(edge.order, Number.MAX_SAFE_INTEGER);
  optionalDate(edge.effectiveFrom);
  optionalDate(edge.effectiveUntil);
  return edge as unknown as Relation;
}

function page(input: unknown, page: number, limit: number) {
  if (input === undefined) return { items: [], next: undefined };
  const data = object(input);
  if (
    !Array.isArray(data.items) ||
    !data.items.length ||
    data.items.length > limit ||
    typeof data.more !== "boolean"
  )
    throw error();
  return {
    items: data.items as unknown[],
    next: data.more ? page + 1 : undefined,
  };
}

async function read(url: URL, size: number, signal?: AbortSignal) {
  const response = await fetch(url, {
    redirect: "error",
    credentials: "same-origin",
    referrerPolicy: "no-referrer",
    signal,
  });
  if (!response.ok || !response.body) throw error();
  const reader = response.body.getReader();
  const data = new Uint8Array(size);
  let offset = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (offset + chunk.value.length > size) throw error();
      data.set(chunk.value, offset);
      offset += chunk.value.length;
    }
    return data.subarray(0, offset);
  } catch (cause) {
    await reader.cancel().catch(() => undefined);
    throw cause;
  } finally {
    reader.releaseLock();
  }
}
const parse = (raw: Uint8Array) => JSON.parse(decoder.decode(raw)) as unknown;
const hex = (raw: ArrayBuffer) =>
  Array.from(new Uint8Array(raw), (n) => n.toString(16).padStart(2, "0")).join(
    "",
  );

export async function openGraph(
  url: URL,
  release: string,
  channel: Manifest["channel"],
  manifestHash: string,
  signal?: AbortSignal,
): Promise<GraphReader> {
  if (
    url.origin !== location.origin ||
    url.pathname !== "/knowledge-data/manifest.json" ||
    url.search ||
    url.hash
  )
    throw error();
  const raw = await read(url, maxBytes, signal);
  if (
    hex(await crypto.subtle.digest("SHA-256", new Uint8Array(raw))) !==
    digest.parse(manifestHash)
  )
    throw error();
  const manifest = object(parse(raw));
  if (
    manifest.version !== 1 ||
    manifest.release !== releaseId.parse(release) ||
    manifest.channel !== channel
  )
    throw error();
  const buckets = sized(manifest.buckets, maxFiles);
  if (!buckets) throw error();
  sized(manifest.count, Number.MAX_SAFE_INTEGER);
  function descriptors(input: unknown, from: number, until: number) {
    const result: Record<string, FileInfo> = {};
    for (const [name, info] of Object.entries(object(input))) {
      if (
        !/^(?:0|[1-9][0-9]*)$/.test(name) ||
        Number(name) < from ||
        Number(name) >= until
      )
        throw error();
      const file = object(info);
      const length = sized(file.bytes, maxBytes);
      if (!length) throw error();
      result[name] = { bytes: length, sha256: digest.parse(file.sha256) };
    }
    return result;
  }
  const directories = descriptors(
    manifest.directories,
    0,
    Math.ceil(buckets / directorySize),
  );
  const pending = new Map<string, Promise<unknown>>();
  async function loadFile(name: string, descriptor: FileInfo) {
    let loaded = pending.get(name);
    if (!loaded) {
      loaded = read(new URL(name + ".json", url), descriptor.bytes).then(
        async (raw) => {
          if (
            raw.length !== descriptor.bytes ||
            hex(await crypto.subtle.digest("SHA-256", new Uint8Array(raw))) !==
              descriptor.sha256
          )
            throw error();
          return parse(raw);
        },
      );
      pending.set(name, loaded);
    }
    try {
      return await loaded;
    } finally {
      pending.delete(name);
    }
  }
  const directoryCache = new Map<number, Record<string, FileInfo>>();
  async function locate(bucket: string) {
    const folder = Math.floor(Number(bucket) / directorySize);
    const file = directories[folder];
    if (!file) return undefined;
    let directory = directoryCache.get(folder);
    if (!directory) {
      directory = descriptors(
        await loadFile("directory-" + folder, file),
        folder * directorySize,
        Math.min(buckets, (folder + 1) * directorySize),
      );
    }
    directoryCache.delete(folder);
    directoryCache.set(folder, directory);
    if (directoryCache.size > 8)
      directoryCache.delete(directoryCache.keys().next().value!);
    return directory[bucket];
  }
  const cache = new Map<string, Map<string, unknown>>();
  async function entry(id: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const name = partition(id, buckets);
    let found = cache.get(name);
    if (!found) {
      const descriptor = await locate(name);
      signal?.throwIfAborted();
      if (!descriptor) return undefined;
      const data = await loadFile("part-" + name, descriptor);
      signal?.throwIfAborted();
      if (!Array.isArray(data)) throw error();
      found = new Map();
      for (const item of data) {
        if (
          !Array.isArray(item) ||
          item.length !== 2 ||
          typeof item[0] !== "string" ||
          partition(item[0], buckets) !== name ||
          found.has(item[0])
        )
          throw error();
        found.set(item[0], item[1] as unknown);
      }
    }
    cache.delete(name);
    cache.set(name, found);
    if (cache.size > 24) cache.delete(cache.keys().next().value!);
    return found.get(id);
  }
  const graph: GraphReader = {
    release,
    async node(ref, signal) {
      const exact = key.parse({ id: ref.id, revision: ref.revision });
      const value = await entry(nKey(exact.id, exact.revision), signal);
      return value === undefined
        ? undefined
        : validNode(value, exact.id, exact.revision);
    },
    async latest(id, signal) {
      const rev = await entry("current/" + contentId.parse(id), signal);
      if (rev === undefined) return undefined;
      return graph.node({ id, revision: revision.parse(rev) }, signal);
    },
    async adjacent(ref, position = 0, signal) {
      const owner = key.parse({ id: ref.id, revision: ref.revision });
      const index = sized(position, Number.MAX_SAFE_INTEGER);
      const found = page(
        await entry(aKey(owner.id, owner.revision, index), signal),
        index,
        edgePageSize,
      );
      return {
        ...found,
        items: found.items.map((item) => relation(item, identity(owner))),
      };
    },
    async list(group, position = 0, signal) {
      if (!/^[a-zA-Z0-9:-]{1,120}$/.test(group)) throw error();
      const index = sized(position, Number.MAX_SAFE_INTEGER);
      const found = page(
        await entry(lKey(group, index), signal),
        index,
        nodePageSize,
      );
      return { ...found, items: found.items.map((item) => key.parse(item)) };
    },
  };
  return graph;
}
