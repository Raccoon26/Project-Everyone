import { z } from "zod";
import {
  decodeOrdinals,
  facets,
  filterValue,
  location,
  manifestSchema,
  pageSize,
  pointerSchema,
  resultSchema,
  rowBlock,
  slot,
  variantKey,
  words,
  type Facet,
  type SearchLocator,
  type SearchManifest,
  type SearchPointer,
  type SearchResult,
  type Segment,
} from "./model.ts";

export type SearchQuery = {
  text: string;
  filters: Partial<Record<Facet, string>>;
  page: number;
  order: "asc" | "desc";
};
export function queryFrom(params: URLSearchParams): SearchQuery {
  const filters: SearchQuery["filters"] = {};
  for (const facet of facets) {
    const checked = filterValue.safeParse(params.get("s-" + facet));
    if (checked.success) filters[facet] = checked.data;
  }
  const number = Number(params.get("sp") ?? "1");
  return {
    text: (params.get("sq") ?? "").trim().slice(0, 160),
    filters,
    page: Number.isSafeInteger(number) && number > 0 ? number : 1,
    order: params.get("so") === "desc" ? "desc" : "asc",
  };
}
const documents = z.array(resultSchema).max(rowBlock);
const posting = z.record(z.string().max(150), z.string());
const decodedDocuments = new WeakMap<object, SearchResult[]>();
const decodedPostings = new WeakMap<object, Record<string, string>>();
type Read = (file: SearchLocator) => Promise<unknown>;

function parsed<T>(
  raw: unknown,
  cache: WeakMap<object, T>,
  validate: (value: unknown) => T,
) {
  if (!raw || typeof raw !== "object") return validate(raw);
  const previous = cache.get(raw);
  if (previous) return previous;
  const value = validate(raw);
  cache.set(raw, value);
  return value;
}

export async function verifySearchBytes(
  data: Uint8Array<ArrayBuffer>,
  file: SearchLocator,
) {
  if (data.length !== file.bytes)
    throw new Error("Search shard length mismatch");
  const digest = [
    ...new Uint8Array(await crypto.subtle.digest("SHA-256", data)),
  ]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  if (digest !== file.sha256) throw new Error("Search shard checksum mismatch");
  return JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(data),
  ) as unknown;
}

export function searchCache(
  load: (path: string, bytes: number) => Promise<Uint8Array<ArrayBuffer>>,
  budget = 8 * 1024 * 1024,
) {
  const cache = new Map<string, { size: number; value: Promise<unknown> }>();
  let retained = 0;
  return (file: SearchLocator) => {
    const path = location(file);
    const cached = cache.get(path);
    if (cached && cached.size === file.bytes) {
      cache.delete(path);
      cache.set(path, cached);
      return cached.value;
    }
    const value = load(path, file.bytes).then((data) =>
      verifySearchBytes(data, file),
    );
    if (file.bytes <= budget) {
      while (retained + file.bytes > budget && cache.size) {
        const first = cache.keys().next().value!;
        retained -= cache.get(first)!.size;
        cache.delete(first);
      }
      const entry = { size: file.bytes, value };
      cache.set(path, entry);
      retained += file.bytes;
      void value.catch(() => {
        if (cache.get(path) === entry) {
          cache.delete(path);
          retained -= file.bytes;
        }
      });
    }
    return value;
  };
}

export async function readCatalog(
  input: unknown,
  read: Read,
  channel: SearchPointer["channel"],
) {
  const pointer = pointerSchema.parse(input);
  if (pointer.channel !== channel) throw new Error("Search channel mismatch");
  const manifest = manifestSchema.parse(await read(pointer.manifest));
  if (
    manifest.channel !== channel ||
    manifest.release !== pointer.release ||
    manifest.segments.length !== pointer.manifest.count
  )
    throw new Error("Search release mismatch");
  return manifest;
}

function intersect(a: number[], b: number[]) {
  const common: number[] = [];
  let i = 0,
    j = 0;
  while (i < a.length && j < b.length) {
    const left = a[i]!,
      right = b[j]!;
    if (left === right) {
      common.push(left);
      i++;
      j++;
    } else if (left < right) i++;
    else j++;
  }
  return common;
}

async function candidates(
  segment: Segment,
  terms: string[],
  read: Read,
  signal?: AbortSignal,
) {
  const filters = terms.filter(
    (key) =>
      key !== "kind:" + segment.kind &&
      key !== "language:" + segment.language &&
      key !== "discipline:" + segment.discipline,
  );
  if (!filters.length) return undefined;
  const bySlot = new Map<number, string[]>();
  for (const key of filters) {
    const i = slot(key, segment.slots);
    if (!segment.buckets[i]) return [];
    const group = bySlot.get(i);
    if (group) group.push(key);
    else bySlot.set(i, [key]);
  }
  let found: number[] | undefined;
  for (const [i, keys] of bySlot) {
    signal?.throwIfAborted();
    const file = segment.buckets[i]!;
    const block = parsed(await read(file), decodedPostings, posting.parse);
    if (Object.keys(block).length !== file.count)
      throw new Error("Search posting count mismatch");
    for (const key of keys) {
      if (!Object.hasOwn(block, key)) return [];
      const list = decodeOrdinals(block[key]!, segment.count);
      found = found ? intersect(found, list) : list;
      if (!found.length) return [];
    }
  }
  return found;
}

export async function search(
  manifests: readonly SearchManifest[],
  query: SearchQuery,
  read: Read,
  settings: { signal?: AbortSignal; tolerateMissing?: boolean } = {},
) {
  const { signal, tolerateMissing } = settings;
  const { filters, order } = query;
  const terms = [
    ...words(query.text)
      .slice(0, 24)
      .map((key) => "q:" + key),
    ...Object.entries(filters).map(([key, value]) => key + ":" + value),
  ];
  const page = Math.max(1, Math.min(query.page, 10_000_000));
  const offset = (page - 1) * pageSize;
  const selection: { segment: Segment; index: number }[] = [];
  let count = 0,
    missing = 0;
  const segments = manifests
    .flatMap((item) => item.segments)
    .filter(
      (segment) =>
        (!filters.language || filters.language === segment.language) &&
        (!filters.kind ||
          filters.kind === segment.kind ||
          (filters.kind === "course" && segment.kind === "textbook")) &&
        (!filters.discipline ||
          !segment.discipline ||
          filters.discipline === segment.discipline),
    )
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  if (order === "desc") segments.reverse();
  // Language and explanation variants increase the number of independent
  // partitions. Read a bounded group concurrently and preserve sorted order.
  for (let start = 0; start < segments.length; start += 6) {
    signal?.throwIfAborted();
    const group = segments.slice(start, start + 6);
    const outcomes = await Promise.allSettled(
      group.map((segment) => candidates(segment, terms, read, signal)),
    );
    signal?.throwIfAborted();
    for (const [index, outcome] of outcomes.entries()) {
      if (outcome.status === "rejected") {
        if (!tolerateMissing) throw outcome.reason;
        missing++;
        continue;
      }
      const segment = group[index]!;
      const matches = outcome.value;
      const size = matches?.length ?? segment.count;
      const limit = Math.min(size, offset + pageSize - count);
      for (let i = Math.max(0, offset - count); i < limit; i++) {
        const position = order === "desc" ? size - 1 - i : i;
        selection.push({ segment, index: matches?.[position] ?? position });
      }
      count += size;
    }
  }
  const results: SearchResult[] = [];
  const selected = new Set<string>();
  const blocks = new Map<string, SearchResult[]>();
  const broken = new Set<string>();
  for (const { segment, index } of selection) {
    signal?.throwIfAborted();
    const file = segment.documents[Math.floor(index / rowBlock)]!;
    if (broken.has(file.sha256)) continue;
    try {
      let block = blocks.get(file.sha256);
      if (!block) {
        block = parsed(await read(file), decodedDocuments, documents.parse);
        if (
          block.length !== file.count ||
          block.some(
            (row) =>
              row.locale !== segment.language || row.kind !== segment.kind,
          )
        )
          throw new Error("Search document range mismatch");
        blocks.set(file.sha256, block);
      }
      const row = block[index % rowBlock];
      if (!row) throw new Error("Search result missing");
      const key = variantKey(row);
      if (selected.has(key)) throw new Error("Duplicate indexed search result");
      selected.add(key);
      results.push(row);
    } catch (error) {
      signal?.throwIfAborted();
      if (!tolerateMissing) throw error;
      broken.add(file.sha256);
      missing++;
    }
  }
  return {
    results,
    count,
    missing,
    page,
    pages: Math.max(1, Math.ceil(count / pageSize)),
  };
}
