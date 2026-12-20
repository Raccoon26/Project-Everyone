import { z } from "zod";

export const kinds = [
  "discipline",
  "topic",
  "course",
  "textbook",
  "unit",
  "concept",
  "question",
  "example",
  "explanation",
  "experiment",
  "curriculum",
  "exam",
  "rule",
] as const;
export const facets = [
  "discipline",
  "topic",
  "course",
  "unit",
  "language",
  "country",
  "region",
  "curriculum",
  "exam",
  "difficulty",
  "type",
  "visualization",
  "offline",
  "level",
  "revision",
  "status",
  "kind",
] as const;
export const pageSize = 24;
export const segmentLimit = 32_768;
export const rowBlock = 256;
export const byteLimit = 2 * 1024 * 1024;
export const assetRoot = "/search-data/";
const digest = z.string().regex(/^[0-9a-f]{64}$/u);
const code = z.string().regex(/^[\p{L}\p{N}][\p{L}\p{N}_.:@-]{0,127}$/u);
const language = z
  .string()
  .max(35)
  .refine((value) => {
    try {
      return Intl.getCanonicalLocales(value)[0] === value;
    } catch {
      return false;
    }
  }, "Use a canonical language tag");
const href = z
  .string()
  .max(500)
  .refine(
    (value) =>
      value.startsWith("/") &&
      !value.startsWith("//") &&
      !value.includes("\\") &&
      !Array.from(value).some((char) => char.charCodeAt(0) <= 32) &&
      !/\/(?:\.{1,2}|%2e)(?:\/|$)/iu.test(value),
  );
export const filterValue = code;
const facetValues = z.array(code);
export const resultSchema = z
  .strictObject({
    id: code,
    revision: z.number().int().positive().max(999_999),
    kind: z.enum(kinds),
    status: z.enum(["published", "withdrawn"]),
    title: z.string().min(1).max(240),
    locale: language,
    href,
    description: z.string().max(320).optional(),
    translation: z
      .strictObject({ id: code, revision: z.number().int().positive() })
      .optional(),
    replacement: href.optional(),
    replacementKey: code.optional(),
    practice: href.optional(),
    filters: z.partialRecord(z.enum(facets), facetValues),
  })
  .superRefine((row, context) => {
    const expected =
      row.kind === "textbook"
        ? "course"
        : row.kind === "rule"
          ? "question-generator"
          : row.kind;
    if (!row.id.startsWith(expected + ":"))
      context.addIssue({
        code: "custom",
        path: ["id"],
        message: "Content kind and ID disagree",
      });
    if (
      (row.status !== "withdrawn" && (row.replacement || row.replacementKey)) ||
      Boolean(row.replacement) !== Boolean(row.replacementKey) ||
      (row.status === "withdrawn" && (row.description || row.practice))
    )
      context.addIssue({ code: "custom", message: "Invalid withdrawn result" });
  });
export type SearchResult = z.infer<typeof resultSchema>;
export type SearchInput = SearchResult & { body?: string };
export type Facet = (typeof facets)[number];
export const locatorSchema = z.strictObject({
  sha256: digest,
  bytes: z.number().int().min(2).max(byteLimit),
  count: z.number().int().min(0).max(segmentLimit),
});
export type SearchLocator = z.infer<typeof locatorSchema>;
export const location = ({ sha256 }: SearchLocator) =>
  assetRoot + sha256 + ".json";
const segmentSchema = z
  .strictObject({
    key: code,
    language,
    kind: z.enum(kinds),
    discipline: code.optional(),
    count: z.number().int().positive().max(segmentLimit),
    documents: z
      .array(locatorSchema)
      .min(1)
      .max(segmentLimit / rowBlock),
    slots: z.number().int().min(1).max(4096),
    buckets: z.record(z.string().regex(/^\d{1,4}$/u), locatorSchema),
  })
  .superRefine((value, context) => {
    if (
      value.documents.reduce((total, item) => total + item.count, 0) !==
        value.count ||
      value.documents.some(
        (item, i) => i < value.documents.length - 1 && item.count !== rowBlock,
      )
    )
      context.addIssue({ code: "custom", message: "Document ranges disagree" });
    if (Object.keys(value.buckets).some((slot) => Number(slot) >= value.slots))
      context.addIssue({ code: "custom", message: "Invalid postings slot" });
  });
export type Segment = z.infer<typeof segmentSchema>;
export const manifestSchema = z
  .strictObject({
    version: z.literal(1),
    release: code,
    channel: z.enum(["public", "test"]),
    segments: z.array(segmentSchema).max(20_000),
    values: z.partialRecord(z.enum(facets), z.array(code).max(2048)),
    labels: z.record(code, z.string().min(1).max(240)),
    withdrawals: z.array(code).max(20_000).default([]),
  })
  .superRefine(({ segments }, context) => {
    if (
      new Set(segments.map(({ key }) => key)).size !== segments.length ||
      segments.some(({ key }, i) => i > 0 && key <= segments[i - 1]!.key)
    )
      context.addIssue({
        code: "custom",
        message: "Duplicate or unordered partitions",
      });
  });
export type SearchManifest = z.infer<typeof manifestSchema>;
export const pointerSchema = z.strictObject({
  version: z.literal(1),
  release: code,
  channel: z.enum(["public", "test"]),
  manifest: locatorSchema,
});
export type SearchPointer = z.infer<typeof pointerSchema>;
export const resultKey = (row: Pick<SearchResult, "id" | "revision">) =>
  row.id + "@" + row.revision;
export const variantKey = (
  row: Pick<SearchResult, "id" | "revision" | "locale">,
) => resultKey(row) + "/" + row.locale;

export function words(source: string) {
  const folded = source
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ァ-ヶ]/gu, (c) => String.fromCharCode(c.charCodeAt(0) - 96));
  const terms = new Set<string>();
  for (const word of folded.match(
    /[\p{Script=Hangul}\s]*\p{Script=Hangul}|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]+|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])[\p{L}\p{N}\p{M}])+/gu,
  ) ?? []) {
    if (
      /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(
        word,
      )
    ) {
      const chars = Array.from(word.replace(/\s/gu, ""));
      if (chars.length === 1) terms.add(chars[0]!);
      for (let i = 1; i < chars.length; i++)
        terms.add(chars[i - 1]! + chars[i]!);
    } else if (word.length <= 64) terms.add(word);
  }
  return [...terms];
}

export function keys(row: SearchInput) {
  const text =
    row.status === "withdrawn"
      ? row.title
      : [row.title, row.description, row.body?.slice(0, 4096)]
          .filter(Boolean)
          .join(" ");
  const terms = words(text)
    .slice(0, 256)
    .map((word) => "q:" + word);
  // Store singleton CJK characters for exact one-character queries.
  for (const char of (
    text
      .normalize("NFKC")
      .match(
        /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu,
      ) ?? []
  ).slice(0, 512))
    terms.push(
      "q:" +
        char.replace(/[ァ-ヶ]/gu, (c) =>
          String.fromCharCode(c.charCodeAt(0) - 96),
        ),
    );
  const filter = {
    ...row.filters,
    language: [row.locale],
    kind: row.kind === "textbook" ? [row.kind, "course"] : [row.kind],
    revision: [String(row.revision)],
    status: [row.status],
  };
  return [
    ...new Set([
      ...terms,
      ...Object.entries(filter).flatMap(([facet, values]) =>
        values.map((value) => facet + ":" + value),
      ),
    ]),
  ];
}

export function slot(key: string, slots: number) {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++)
    hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
  return (hash >>> 0) % slots;
}

export function encodeOrdinals(values: readonly number[]) {
  const deltas: number[] = [];
  let previous = -1;
  for (const value of values) {
    let delta = value - previous;
    while (delta >= 128) {
      deltas.push((delta & 127) | 128);
      delta >>>= 7;
    }
    deltas.push(delta);
    previous = value;
  }
  return new Uint8Array(deltas);
}

export function decodeOrdinals(encoded: string, count: number) {
  if (encoded.length > count * 4 + 8 || encoded.length % 4 !== 0)
    throw new Error("Invalid search postings");
  const raw = globalThis.atob(encoded);
  const values: number[] = [];
  let delta = 0,
    shift = 0,
    previous = -1;
  for (let i = 0; i < raw.length; i++) {
    const byte = raw.charCodeAt(i);
    delta += (byte & 127) << shift;
    if (byte & 128) {
      shift += 7;
      if (shift > 14) throw new Error("Invalid search ordinal");
      continue;
    }
    if (delta < 1 || previous + delta >= count)
      throw new Error("Invalid search ordinal");
    previous += delta;
    values.push(previous);
    delta = 0;
    shift = 0;
  }
  if (shift) throw new Error("Incomplete search postings");
  return values;
}
