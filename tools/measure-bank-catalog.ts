import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  writeFile,
  readdir,
  realpath,
} from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { sha256 } from "../packages/content-schema/src/canonical.ts";
import {
  manifestSchema,
  readSnapshotShard,
} from "../packages/content-schema/src/snapshot.ts";
import type {
  BankCatalog,
  IndexPage,
  Locator,
  QuestionRow,
} from "../packages/assessment-engine/src/contracts.ts";
import { questionDetails } from "../packages/content-schema/src/questions.ts";
import { gradingReviewRoot } from "./design-review-server.mjs";

const repository = await realpath(resolve(import.meta.dirname, ".."));
async function local(path: string) {
  const target = await realpath(resolve(repository, path));
  assert(
    target.startsWith(repository + sep),
    "Benchmark paths must stay in the repository",
  );
  return target;
}
const log = await local(
  process.argv[2] ?? "test-results/release-scale/results.jsonl",
);
type Partition = {
  first: number;
  through: number;
  count: number;
  bankFiles: number;
};
async function releaseLog() {
  const lines = (await readFile(log, "utf8")).split(/\r?\n/u);
  // A producer may still be appending the final line of this JSONL file.
  if (lines.at(-1)?.length) lines.pop();
  return lines
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line));
}
const input = await releaseLog();
const releaseRoot = await local(input[0].root);
let parts: Partition[] = input
  .filter((row) => row.partition)
  .map((row) => row.partition);
const total = Number(process.argv[3] ?? parts.at(-1)?.through);
assert(Number.isSafeInteger(total) && total > 0 && total <= input[0].maximum);
async function nextPart(first: number): Promise<Partition> {
  const deadline = performance.now() + 10 * 60_000;
  while (true) {
    const part = parts.find((item) => item.first === first);
    if (part) {
      assert(
        part.count === part.through - first &&
          part.through <= total &&
          part.count > 0,
      );
      return part;
    }
    assert(
      process.argv[3] && performance.now() < deadline,
      `Missing completed release partition from ${first}`,
    );
    await delay(2000);
    parts = (await releaseLog())
      .filter((row) => row.partition)
      .map((row) => row.partition);
  }
}
const parent = resolve(
  repository,
  process.env.PE_BANK_SCALE_OUTPUT ?? "test-results/bank-scale",
);
assert(parent.startsWith(repository + sep));
await mkdir(parent, { recursive: true });
const root = await mkdtemp(join(await local(parent), "catalog-"));
const bank = join(root, "question-bank");
await mkdir(join(bank, "pages"), { recursive: true });
const fixtureCatalog = JSON.parse(
  await readFile(join(gradingReviewRoot, "question-bank/catalog.json"), "utf8"),
) as BankCatalog;
const fixturePage = JSON.parse(
  await readFile(
    join(gradingReviewRoot, fixtureCatalog.indices.all!.first!.path),
    "utf8",
  ),
) as IndexPage;
const exactFixture = fixturePage.fixed.find(
  ({ key }) => key.id === "question:dev08-1",
);
assert(exactFixture?.fragment && exactFixture.gradingAssets);
const lookup = new DatabaseSync(join(root, "bank-keys.sqlite"));
lookup.exec(
  "CREATE TABLE exact(id TEXT PRIMARY KEY, page INTEGER NOT NULL) WITHOUT ROWID",
);
const insert = lookup.prepare("INSERT INTO exact VALUES (?, ?)");
let pageId = 0,
  files = 0,
  bytes = 0,
  largest = 0;
const groupPages = new Map<string, Locator[]>();
const pending = new Map<string, QuestionRow[]>();
const begin = performance.now();
async function emit(value: unknown): Promise<Locator> {
  const path = `/question-bank/pages/${++pageId}.json`;
  const contents = Buffer.from(JSON.stringify(value));
  assert(
    contents.length <= 512 * 1024,
    `Bank asset exceeds client budget: ${path}`,
  );
  await writeFile(join(root, path), contents, { flag: "wx" });
  files++;
  bytes += contents.length;
  largest = Math.max(largest, contents.length);
  return { path, bytes: contents.length, sha256: sha256(contents) };
}
async function page(group: string, rows: QuestionRow[]) {
  const pages = groupPages.get(group) ?? [];
  const labels = Object.fromEntries(
    rows
      .flatMap(({ facets }) => [
        ...facets.units,
        ...facets.courses,
        ...facets.curricula,
        ...facets.topics,
        ...facets.exams,
      ])
      .map(({ id }) => [id, id]),
  );
  pages.push(
    await emit({ fixed: rows, rules: [], labels } satisfies IndexPage),
  );
  groupPages.set(group, pages);
  if (group === "all")
    for (const row of rows) insert.run(row.key.id, pages.length);
}
async function addGroups(rows: QuestionRow[]) {
  for (const row of rows)
    for (const group of row.facets.disciplines) {
      const queue = pending.get(group) ?? [];
      queue.push(row);
      if (queue.length === 64) {
        await page(group, queue);
        pending.set(group, []);
      } else pending.set(group, queue);
    }
}

// Materialize a small exact-revision detail from the verified last release for
// the end-to-end lookup test. Other synthetic rows are metadata-only: the
// full-scale individual HTML fragment budget is measured separately.
const sampleId = `question:scale-${total - 1}`;
async function sampleDetail(last: Partition) {
  const snapshot = join(
    releaseRoot,
    `part-${last.first}`,
    "releases",
    `scale-${last.first}`,
  );
  const manifest = manifestSchema.parse(
    JSON.parse(await readFile(join(snapshot, "manifest.json"), "utf8")),
  );
  const questionShards = manifest.files.filter(
    (file) => file.kind === "question",
  );
  let sample;
  for (const shard of questionShards) {
    sample = (await readSnapshotShard(snapshot, shard)).find(
      (row) => row.id === sampleId,
    );
    if (sample) break;
  }
  assert(sample, "Last synthetic detail is absent from verified snapshot");
  const escape = (text: string) =>
    text
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  const details = questionDetails.parse(sample.data.practice);
  const variant = {
    key: { id: sample.id, revision: sample.revision },
    type: sample.data.type,
    locale: sample.locale,
    title: sample.title,
    format: "text",
    choices: details.choices,
    fields: details.fields,
    categories: details.categories,
  };
  const article = Buffer.from(
    `<html lang="en"><body><main data-bank-fragment="${escape(sample.id + "@" + sample.revision)}"><section data-bank-variant="${escape(JSON.stringify(variant))}" lang="${escape(sample.locale)}" dir="auto"><p>${escape(String(sample.data.prompt))}</p></section></main></body></html>`,
  );
  const fragmentPath = "/question-bank/items/9000001/";
  await mkdir(join(root, fragmentPath), { recursive: true });
  await writeFile(join(root, fragmentPath, "index.html"), article);
  return {
    key: variant.key,
    locator: {
      path: fragmentPath,
      bytes: article.length,
      sha256: sha256(article),
    },
  };
}

try {
  lookup.exec("BEGIN");
  await page("all", [exactFixture]);
  await addGroups([exactFixture]);
  let detail: Awaited<ReturnType<typeof sampleDetail>> | undefined;
  for (let first = 0; first < total;) {
    const part = await nextPart(first);
    if (part.through === total) detail = await sampleDetail(part);
    const directory = join(releaseRoot, `part-${part.first}`, "bank");
    const names = (await readdir(directory))
      .filter((name) => /^\d+\.json$/u.test(name))
      .sort((a, b) => Number(a.slice(0, -5)) - Number(b.slice(0, -5)));
    assert.equal(names.length, part.bankFiles);
    let count = 0;
    for (const name of names) {
      const rows = JSON.parse(
        await readFile(join(directory, name), "utf8"),
      ) as QuestionRow[];
      for (const row of rows)
        if (row.key.id === sampleId) {
          assert(detail);
          assert.equal(row.key.revision, detail.key.revision);
          row.fragment = detail.locator;
        }
      count += rows.length;
      await page("all", rows);
      await addGroups(rows);
    }
    assert.equal(count, part.count);
    first = part.through;
    console.log(JSON.stringify({ bankThrough: part.through, files, bytes }));
  }
  assert(detail);
  lookup.exec("COMMIT");
  for (const [group, rows] of pending) if (rows.length) await page(group, rows);
  const indices: BankCatalog["indices"] = {};
  for (const [group, pages] of groupPages) {
    const directories = [];
    for (let i = 0; i < pages.length; i += 64)
      directories.push(await emit(pages.slice(i, i + 64)));
    indices[group] = { pages: pages.length, first: pages[0], directories };
  }
  const reviewLookup: NonNullable<BankCatalog["reviewLookup"]> = [];
  let bucket: Record<string, number> = {},
    lastKey = "",
    entries = 0;
  for (const item of lookup
    .prepare("SELECT id,page FROM exact ORDER BY id")
    .iterate()) {
    lastKey = String(item.id);
    bucket[lastKey] = Number(item.page);
    if (++entries % 1024 === 0) {
      reviewLookup.push({ through: lastKey, file: await emit(bucket) });
      bucket = {};
    }
  }
  if (entries % 1024)
    reviewLookup.push({ through: lastKey, file: await emit(bucket) });
  assert.equal(entries, total + 1);
  const catalog = Buffer.from(
    JSON.stringify({
      version: 1,
      release: "dev23-synthetic-bank",
      asOf: "2026-06-01",
      disciplines: fixtureCatalog.disciplines,
      indices,
      reviewLookup,
    } satisfies BankCatalog),
  );
  await writeFile(join(bank, "catalog.json"), catalog);
  const samplePage = Number(
    lookup.prepare("SELECT page FROM exact WHERE id=?").get(sampleId)?.page,
  );
  const bucketLocator = reviewLookup.find(
    (entry) => sampleId <= entry.through,
  )!;
  const mapping = JSON.parse(
    await readFile(join(root, bucketLocator.file.path), "utf8"),
  );
  assert.equal(mapping[sampleId], samplePage);
  console.log(
    JSON.stringify({
      root,
      syntheticQuestions: total,
      fixtureQuestion: exactFixture.key.id,
      exactSample: detail.key,
      samplePage,
      allPages: indices.all!.pages,
      disciplineGroups: groupPages.size - 1,
      files: files + 2,
      bytes: bytes + catalog.length + detail.locator.bytes,
      largest: Math.max(largest, catalog.length, detail.locator.bytes),
      catalogBytes: catalog.length,
      catalogFits: catalog.length <= 512 * 1024,
      elapsedMs: performance.now() - begin,
      maxRssKiB: process.resourceUsage().maxRSS,
    }),
  );
  assert(
    catalog.length <= 512 * 1024,
    "Maximum bank catalog exceeds client size limit",
  );
} finally {
  lookup.close();
}
