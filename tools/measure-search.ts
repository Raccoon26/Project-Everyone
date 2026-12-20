import { mkdir, mkdtemp, readFile, realpath, readdir } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { cpus, release as osRelease, totalmem } from "node:os";
import { performance } from "node:perf_hooks";
import {
  openSearchBuild,
  publishSearch,
  updateSearch,
} from "../packages/content-schema/src/search/build.ts";
import {
  queryFrom,
  readCatalog,
  search,
  searchCache,
} from "../packages/content-schema/src/search/query.ts";
import {
  resultSchema,
  segmentLimit,
  type SearchInput,
} from "../packages/content-schema/src/search/model.ts";

const repository = await realpath(resolve(import.meta.dirname, ".."));
const output = resolve(
  repository,
  process.env.PE_SEARCH_OUTPUT ?? "test-results/search-scale",
);
if (!output.startsWith(repository + sep))
  throw new Error("Search measurements must stay inside the repository");
await mkdir(output, { recursive: true });
const safe = await realpath(output);
if (!safe.startsWith(repository + sep))
  throw new Error("Search measurements must stay inside the repository");
const area = await mkdtemp(join(safe, "search-"));
const subjects = [
  "mathematics",
  "statistics",
  "physics",
  "chemistry",
  "biology",
  "geology",
  "astronomy",
  "engineering",
  "computing",
  "language",
  "history",
  "literature",
  "philosophy",
  "culture",
  "society",
  "economics",
  "law",
  "health",
  "music",
  "arts",
  "education",
  "environment",
  "archaeology",
];
const languages = ["en", "ko", "ja", "zh-Hans", "zh-Hant"];
const body = [
  "chronology narrative evidence",
  "역사 문학 자료",
  "古典文学 と 地域研究",
  "历史 文学 资料",
  "歷史 文學 資料",
];
const seed = 1238233;
const sizes = process.argv
  .slice(2)
  .filter((arg) => !arg.startsWith("--"))
  .map(Number);
if (!sizes.length) sizes.push(1000, 10000, 100000, 1000000);
const extended = process.argv.includes("--extended");
const elapsed = (start: number) =>
  Math.round((performance.now() - start) * 10) / 10;
const memory = () => process.resourceUsage().maxRSS;
const percentile = (items: number[], p: number) =>
  items.sort((a, b) => a - b)[Math.floor((items.length - 1) * p)];

function fixture(
  index: number,
  subject: number,
  language: number,
  kind: SearchInput["kind"],
  groupNumber: number,
): SearchInput {
  const slug = index.toString(36).padStart(7, "0");
  const discipline =
    subject === 22
      ? "discipline:archaeology"
      : "discipline:" + String(subject + 1).padStart(2, "0");
  const type = ["choice", "proof", "numeric", "short", "classify"][
    (index + subject) % 5
  ]!;
  const id = (kind === "rule" ? "question-generator" : kind) + ":scale-" + slug;
  const formulation = Math.imul(index + 1, seed) >>> 0;
  const group = subjects[subject]!;
  const description =
    body[language] +
    " " +
    ["comparison", "sequence", "extent", "evidence", "source"][formulation % 5];
  return {
    id,
    revision: index % 23 === 0 ? 2 : 1,
    kind,
    status: "published",
    locale: languages[language]!,
    title: group + " " + description + " " + slug,
    description,
    body: description + " curriculum study " + group + " " + (formulation % 37),
    href: "/learn/?entry=" + encodeURIComponent(id),
    filters: {
      discipline: [discipline],
      topic: ["topic:scale-" + groupNumber],
      course: ["course:scale-" + Math.floor(index / 100)],
      unit: ["unit:scale-" + Math.floor(index / 10)],
      difficulty: [["introductory", "standard", "advanced"][formulation % 3]!],
      level: [String(index % 10)],
      type: [type],
      country: [
        language === 1
          ? "KR"
          : language === 2
            ? "JP"
            : language === 3
              ? "CN"
              : language === 4
                ? "TW"
                : "NZ",
      ],
      curriculum: ["curriculum:scale-" + language + "@" + ((index % 2) + 1)],
    },
  };
}

console.log(
  JSON.stringify({
    platform: process.platform,
    os: osRelease(),
    cpu: cpus()[0]?.model,
    ram: totalmem(),
    node: process.version,
    seed,
    area,
  }),
);
for (const count of sizes) {
  if (![1000, 10000, 100000, 500000, 1000000, 2000000].includes(count))
    throw new Error("Unknown scale test size");
  const useExtended = extended && count >= 1000000;
  const planned: { kind: SearchInput["kind"]; count: number }[] = [
    { kind: "question", count },
    ...(useExtended
      ? [
          { kind: "example" as const, count: 500000 },
          { kind: "rule" as const, count: 10000 },
          { kind: "unit" as const, count: 100000 },
          { kind: "experiment" as const, count: 1000 },
        ]
      : []),
  ];
  const root = join(area, String(count));
  const directory = join(root, "search-data");
  const builder = await openSearchBuild(
    directory,
    "search-measure-" + count,
    "test",
  );
  let generation = 0,
    validation = 0,
    construction = 0,
    sample: SearchInput | undefined,
    samplePartition = "";
  for (const { kind, count: size } of planned) {
    for (let group = 0; group < subjects.length * languages.length; group++) {
      const first = Math.floor(
        (group * size) / (subjects.length * languages.length),
      );
      const end = Math.floor(
        ((group + 1) * size) / (subjects.length * languages.length),
      );
      for (
        let firstInBatch = first;
        firstInBatch < end;
        firstInBatch += segmentLimit
      ) {
        const subject = group % subjects.length,
          lang = Math.floor(group / subjects.length);
        const key =
          kind +
          "." +
          String(group).padStart(3, "0") +
          "." +
          Math.floor((firstInBatch - first) / segmentLimit);
        let start = performance.now();
        const rows = Array.from(
          { length: Math.min(end - firstInBatch, segmentLimit) },
          (_, i) => fixture(firstInBatch + i, subject, lang, kind, group),
        );
        generation += elapsed(start);
        start = performance.now();
        for (const row of rows) {
          const fields = { ...row };
          delete fields.body;
          resultSchema.parse(fields);
        }
        validation += elapsed(start);
        if (kind === "question" && group === 0) {
          sample = rows[0];
          samplePartition = key;
        }
        start = performance.now();
        await builder.append(key, rows);
        construction += elapsed(start);
      }
    }
  }
  // A separate language partition exercises exact variants of already indexed
  // questions. It does not increase the independent question count.
  const translationStarted = performance.now();
  const translationCount = Math.min(
    1000,
    Math.floor(count / (subjects.length * languages.length)),
  );
  const translated = Array.from({ length: translationCount }, (_, index) => {
    const original = fixture(index, 0, 0, "question", 0);
    return {
      ...original,
      locale: "ar",
      title: "مادة تجريبية " + index,
      description: "مقارنة بيانات تعليمية تجريبية",
      body: "مقارنة بيانات تعليمية تجريبية " + index,
      translation: { id: "translation:scale-ar-" + index, revision: 1 },
    };
  });
  await builder.append("question.translation-ar", translated);
  construction += elapsed(translationStarted);
  let start = performance.now();
  const complete = await builder.finish();
  construction += elapsed(start);
  start = performance.now();
  await publishSearch(directory, complete.pointer, "test");
  const verificationMs = elapsed(start);
  let downloaded = 0,
    requests = 0;
  const read = searchCache(
    async (path) => {
      const value = await readFile(join(root, path));
      downloaded += value.length;
      requests++;
      return new Uint8Array(value);
    },
    2 * 1024 * 1024,
  );
  const manifest = await readCatalog(complete.pointer, read, "test");
  const query = queryFrom(
    new URLSearchParams({
      sq: "chronology",
      "s-kind": "question",
      "s-language": "en",
      "s-discipline": "discipline:01",
    }),
  );
  start = performance.now();
  const firstPage = await search([manifest], query, read);
  if (
    firstPage.count !== Math.floor(count / (subjects.length * languages.length))
  )
    throw new Error("Search result count disagrees with the fixture");
  const firstQueryMs = elapsed(start),
    coldBytes = downloaded,
    coldRequests = requests;
  const samples = [];
  const firstIds = new Set(firstPage.results.map((row) => row.id));
  if (firstIds.size !== firstPage.results.length)
    throw new Error("Duplicate question on the first page");
  if (firstPage.pages > 1) {
    const secondPage = await search([manifest], { ...query, page: 2 }, read);
    if (secondPage.results.some((row) => firstIds.has(row.id)))
      throw new Error("Adjacent search pages overlap");
  }
  const arabic = await search(
    [manifest],
    queryFrom(
      new URLSearchParams({ "s-language": "ar", "s-kind": "question" }),
    ),
    read,
  );
  if (
    arabic.count !== translationCount ||
    arabic.results.some(
      (row) =>
        !row.translation ||
        row.revision !==
          fixture(parseInt(row.id.slice(-7), 36), 0, 0, "question", 0).revision,
    )
  )
    throw new Error("Translated question count or original revision mismatch");
  for (let i = 0; i < 100; i++) {
    start = performance.now();
    const result = await search(
      [manifest],
      {
        ...query,
        page: (i % Math.min(firstPage.pages, 19)) + 1,
        order: i % 2 ? "asc" : "desc",
      },
      read,
    );
    if (!result.results.length)
      throw new Error("Search page unexpectedly empty");
    samples.push(elapsed(start));
  }
  start = performance.now();
  await search(
    [manifest],
    { ...query, filters: { ...query.filters, level: "0" } },
    read,
  );
  const filterMs = elapsed(start);
  start = performance.now();
  const unfiltered = await search(
    [manifest],
    queryFrom(new URLSearchParams()),
    read,
  );
  if (
    unfiltered.count !==
    planned.reduce((sum, group) => sum + group.count, 0) + translationCount
  )
    throw new Error("Search category counts disagree");
  const browse = elapsed(start);
  const metrics = {
    count,
    examples: useExtended ? 500000 : 0,
    rules: useExtended ? 10000 : 0,
    units: useExtended ? 100000 : 0,
    experiments: useExtended ? 1000 : 0,
    translations: translationCount,
    variants: 0,
    revisedQuestions: Math.ceil(count / 23),
    generationMs: generation,
    validationMs: validation,
    constructionMs: construction,
    verificationMs,
    firstQueryMs,
    filterMs,
    browseMs: browse,
    p50: percentile(samples, 0.5),
    p95: percentile(samples, 0.95),
    p99: percentile(samples, 0.99),
    querySamples: samples.length,
    coldBytes,
    coldRequests,
    files: complete.filesWritten + 1,
    bytes: complete.bytesWritten,
    peakRssKiB: memory(),
  };
  start = performance.now();
  const changed = Array.from(
    {
      length: Math.min(
        segmentLimit,
        Math.floor(count / (subjects.length * languages.length)),
      ),
    },
    (_, i) =>
      i === 0
        ? {
            ...sample!,
            description: "Revised evidence",
            revision: sample!.revision + 1,
          }
        : fixture(i, 0, 0, "question", 0),
  );
  const updated = await updateSearch(
    directory,
    complete.pointer,
    manifest.release + "-update",
    "test",
    new Map([
      [samplePartition, changed],
      ["question.translation-ar", translated.slice(1)],
    ]),
  );
  await publishSearch(directory, updated.pointer, "test");
  const updatedManifest = await readCatalog(updated.pointer, read, "test");
  const previousTranslation = await search(
    [updatedManifest],
    queryFrom(
      new URLSearchParams({ "s-language": "ar", "s-kind": "question" }),
    ),
    read,
  );
  if (previousTranslation.count !== translationCount - 1)
    throw new Error("Stale translation survived the source revision update");
  const updateMs = elapsed(start);
  start = performance.now();
  await publishSearch(directory, complete.pointer, "test");
  const rollbackMs = elapsed(start);
  console.log(
    JSON.stringify({
      ...metrics,
      peakRssKiB: memory(),
      updateMs,
      rollbackMs,
      updatedFiles: updated.filesWritten,
      outputFiles: (await readdir(directory)).length,
      root,
    }),
  );
}
