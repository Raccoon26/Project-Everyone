import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import {
  mkdir,
  readFile,
  rename,
  rmdir,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import {
  byteLimit,
  encodeOrdinals,
  keys,
  manifestSchema,
  pointerSchema,
  resultKey,
  resultSchema,
  rowBlock,
  segmentLimit,
  slot,
  variantKey,
  type SearchInput,
  type SearchLocator,
  type SearchManifest,
  type SearchPointer,
  type Segment,
  type Facet,
} from "./model.ts";

const hash = (contents: Uint8Array) =>
  createHash("sha256").update(contents).digest("hex");
const filename = ({ sha256 }: SearchLocator) => sha256 + ".json";
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export async function openSearchBuild(
  directory: string,
  release: string,
  channel: SearchPointer["channel"],
  labels: Record<string, string> = {},
  retained: Segment[] = [],
  withdrawals: string[] = [],
) {
  await mkdir(directory, { recursive: true });
  const segments: Segment[] = [];
  const ids = new Set<string>();
  const published = new Set<string>();
  const blocked = new Set(withdrawals);
  const options: Partial<Record<Facet, Set<string>>> = {};
  let bytesWritten = 0,
    filesWritten = 0;
  async function write(value: unknown, count: number) {
    const bytes = Buffer.from(JSON.stringify(value));
    if (bytes.length > byteLimit)
      throw new Error("Split an oversized search shard");
    const locator = { sha256: hash(bytes), bytes: bytes.length, count };
    try {
      await writeFile(join(directory, filename(locator)), bytes, {
        flag: "wx",
      });
      bytesWritten += bytes.length;
      filesWritten++;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      await verifyAsset(directory, locator);
    }
    return locator;
  }
  function register(row: SearchInput) {
    const id = variantKey(row);
    if (ids.has(id)) throw new Error("Duplicate search record " + id);
    ids.add(id);
    if (row.status === "published") {
      if (blocked.has(row.id) || blocked.has(resultKey(row)))
        throw new Error("Withdrawn search record is marked published");
      published.add(resultKey(row));
    } else blocked.add(resultKey(row));
    for (const [name, values] of Object.entries({
      ...row.filters,
      language: [row.locale],
      kind: row.kind === "textbook" ? [row.kind, "course"] : [row.kind],
      status: [row.status],
      revision: [String(row.revision)],
    })) {
      const key = name as Facet;
      const known = (options[key] ??= new Set());
      // Autocomplete suggestions are bounded. All valid facet IDs are still indexed.
      if (known.size < 2048)
        for (const value of values) if (known.size < 2048) known.add(value);
    }
  }
  const replacements = new Set<string>();
  for (const segment of retained) {
    for (const file of segment.documents) {
      const rows = JSON.parse(await verifyAsset(directory, file)) as unknown[];
      for (const raw of rows) {
        const row = resultSchema.parse(raw);
        register(row);
        if (row.replacementKey) replacements.add(row.replacementKey);
      }
    }
    segments.push(segment);
  }
  async function append(partition: string, input: SearchInput[]) {
    if (!input.length) return;
    if (input.length > segmentLimit)
      throw new Error("Split the search partition before building");
    const rows = input.sort(
      (a, b) =>
        order(
          a.title.normalize("NFKC").toLowerCase(),
          b.title.normalize("NFKC").toLowerCase(),
        ) ||
        order(a.id, b.id) ||
        a.revision - b.revision,
    );
    const { locale: language, kind } = rows[0]!;
    if (rows.some((row) => row.locale !== language || row.kind !== kind))
      throw new Error("Mixed language or kind in a search partition");
    const discipline = rows[0]!.filters.discipline?.[0];
    const uniform = rows.every(
      (row) =>
        row.filters.discipline?.includes(discipline ?? "") &&
        row.filters.discipline.length === 1,
    )
      ? discipline
      : undefined;
    const postings = new Map<string, number[]>();
    const documents: SearchLocator[] = [];
    for (let from = 0; from < rows.length; from += rowBlock) {
      const block = rows.slice(from, from + rowBlock).map((row, i) => {
        const { body, ...fields } = row;
        const document = resultSchema.parse(fields);
        if (document.replacementKey) replacements.add(document.replacementKey);
        register(document);
        for (const key of keys({ ...document, body })) {
          const list = postings.get(key);
          if (list) list.push(from + i);
          else postings.set(key, [from + i]);
        }
        return document;
      });
      documents.push(await write(block, block.length));
    }
    const entries = [...postings]
      .sort(([a], [b]) => order(a, b))
      .map(
        ([key, values]) =>
          [
            key,
            Buffer.from(encodeOrdinals(values)).toString("base64"),
          ] as const,
      );
    let slots = Math.max(1, Math.ceil(entries.length / 1600));
    let groups: Record<string, string>[];
    for (;;) {
      if (slots > 4096)
        throw new Error("Search postings require a smaller partition");
      groups = Array.from(
        { length: slots },
        () => Object.create(null) as Record<string, string>,
      );
      for (const [key, value] of entries)
        groups[slot(key, slots)]![key] = value;
      if (
        groups.every(
          (group) => Buffer.byteLength(JSON.stringify(group)) <= byteLimit,
        )
      )
        break;
      slots *= 2;
    }
    const buckets: Record<string, SearchLocator> = {};
    for (const [index, data] of groups.entries()) {
      const count = Object.keys(data).length;
      if (count > bucketsLimit)
        throw new Error("Too many posting keys in a shard");
      if (count) buckets[index] = await write(data, count);
    }
    segments.push({
      key: partition,
      language,
      kind,
      count: rows.length,
      documents,
      slots,
      buckets,
      ...(uniform ? { discipline: uniform } : {}),
    });
  }
  return {
    append,
    async finish() {
      if ([...replacements].some((key) => !published.has(key)))
        throw new Error(
          "Replacement is not present and published in this search release",
        );
      const values = Object.fromEntries(
        Object.entries(options).map(([key, set]) => [
          key,
          [...set].sort(order),
        ]),
      );
      if ([...blocked].some((key) => published.has(key)))
        throw new Error("Withdrawn search record is marked published");
      const manifest = manifestSchema.parse({
        version: 1,
        release,
        channel,
        segments: segments.sort((a, b) => order(a.key, b.key)),
        values,
        labels,
        withdrawals: [...blocked].sort(order),
      });
      const locator = await write(manifest, segments.length);
      const pointer = pointerSchema.parse({
        version: 1,
        release,
        channel,
        manifest: locator,
      });
      return { pointer, manifest, filesWritten, bytesWritten };
    },
  };
}
const bucketsLimit = segmentLimit;

async function verifyAsset(directory: string, locator: SearchLocator) {
  const value = await readFile(join(directory, filename(locator)));
  if (value.length !== locator.bytes || hash(value) !== locator.sha256)
    throw new Error("Search shard integrity: " + filename(locator));
  return value.toString("utf8");
}

export async function verifySearch(
  directory: string,
  pointerInput: unknown,
  channel: SearchPointer["channel"],
) {
  const pointer = pointerSchema.parse(pointerInput);
  if (pointer.channel !== channel) throw new Error("Search channel mismatch");
  const manifest = manifestSchema.parse(
    JSON.parse(await verifyAsset(directory, pointer.manifest)),
  );
  if (
    manifest.release !== pointer.release ||
    manifest.channel !== channel ||
    manifest.segments.length !== pointer.manifest.count
  )
    throw new Error("Search release mismatch");
  for (const segment of manifest.segments) {
    for (const locator of [
      ...segment.documents,
      ...Object.values(segment.buckets),
    ])
      await verifyAsset(directory, locator);
  }
  return { pointer, manifest };
}

export async function publishSearch(
  directory: string,
  input: unknown,
  channel: SearchPointer["channel"],
) {
  const { pointer, manifest } = await verifySearch(directory, input, channel);
  const lock = join(directory, ".catalog-lock");
  const staging = join(
    directory,
    `.catalog-${process.pid}-${crypto.randomUUID()}.tmp`,
  );
  await mkdir(lock);
  try {
    const prior = await readFile(join(directory, "catalog.json"), "utf8").catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return undefined;
      },
    );
    if (prior) {
      const base = pointerSchema.parse(JSON.parse(prior));
      const previous = manifestSchema.parse(
        JSON.parse(await verifyAsset(directory, base.manifest)),
      );
      if (base.channel !== channel || previous.channel !== channel)
        throw new Error("Cannot replace a different search channel");
      const protectedKeys = new Set(manifest.withdrawals);
      if (previous.withdrawals.some((key) => !protectedKeys.has(key)))
        throw new Error("Search rollback would drop a withdrawal");
    }
    await writeFile(staging, JSON.stringify(pointer), { flag: "wx" });
    await rename(staging, join(directory, "catalog.json"));
  } finally {
    try {
      await unlink(staging).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
    } finally {
      await rmdir(lock);
    }
  }
  return manifest;
}

export async function updateSearch(
  directory: string,
  previous: unknown,
  release: string,
  channel: SearchPointer["channel"],
  changes: ReadonlyMap<string, SearchInput[]>,
  labels?: Record<string, string>,
) {
  const { manifest } = await verifySearch(directory, previous, channel);
  const retained = manifest.segments.filter(({ key }) => !changes.has(key));
  const builder = await openSearchBuild(
    directory,
    release,
    channel,
    labels ?? manifest.labels,
    retained,
    manifest.withdrawals,
  );
  for (const [key, rows] of changes) await builder.append(key, rows);
  return builder.finish();
}

export function searchAssets({
  pointer,
  manifest,
}: {
  pointer: SearchPointer;
  manifest: SearchManifest;
}) {
  return [
    pointer.manifest,
    ...manifest.segments.flatMap((part) => [
      ...part.documents,
      ...Object.values(part.buckets),
    ]),
  ].map(filename);
}
