import assert from "node:assert/strict";
import { readFile, readdir, stat, realpath } from "node:fs/promises";
import { relative, resolve, join, sep, extname } from "node:path";
import { productRoot, gradingReviewRoot } from "./design-review-server.mjs";
import { assessStaticBudget } from "./usage-model.ts";
import {
  manifestSchema,
  pointerSchema,
  location,
} from "../packages/content-schema/src/search/model.ts";
import { verifySearchBytes } from "../packages/content-schema/src/search/query.ts";

const repository = await realpath(resolve(import.meta.dirname, ".."));
async function local(input: string) {
  const path = await realpath(resolve(repository, input));
  assert(
    path.startsWith(repository + sep),
    "Measurement paths must stay in the project",
  );
  return path;
}
function classify(path: string) {
  if (path.startsWith("search-data/")) return "search";
  if (path.startsWith("question-bank/")) return "question";
  if (path.startsWith("grading-bank/")) return "grading";
  if (path.startsWith("learning-media/")) return "media";
  if (
    path.startsWith("offline-packs/") ||
    path === "offline-catalog.json" ||
    path === "service-worker.js"
  )
    return "offline";
  if (path.endsWith(".html") && /\/(?:textbook|units|concepts)\//u.test(path))
    return "textbook";
  if (/\.(?:png|jpe?g|avif|webp|gif|svg)$/iu.test(path)) return "image";
  return extname(path).slice(1) || "other";
}
async function inventory(root: string) {
  const directory = await local(root);
  const groups: Record<string, { files: number; bytes: number }> = {};
  const manifests = { files: 0, bytes: 0 };
  const hashFiles = { files: 0, bytes: 0 };
  let count = 0,
    bytes = 0,
    largest = 0;
  for (const entry of await readdir(directory, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile()) continue;
    const file = join(entry.parentPath, entry.name);
    const size = (await stat(file)).size;
    const name = classify(relative(directory, file).split(sep).join("/"));
    const group = groups[name] ?? { files: 0, bytes: 0 };
    group.files++;
    group.bytes += size;
    groups[name] = group;
    if (/manifest\.json$|\.webmanifest$/u.test(entry.name)) {
      manifests.files++;
      manifests.bytes += size;
    }
    if (/^sha256sums\.txt$|\.(?:sha256|sha256sum)$/iu.test(entry.name)) {
      hashFiles.files++;
      hashFiles.bytes += size;
    }
    count++;
    bytes += size;
    largest = Math.max(largest, size);
  }
  return {
    ...assessStaticBudget(count, largest),
    bytes,
    groups,
    manifests,
    hashFiles,
  };
}
const product = await inventory(productRoot);
const review = await inventory(gradingReviewRoot);
console.log(JSON.stringify({ product, syntheticReview: review }));
let searchFiles = 0,
  searchBytes = 0,
  searchDocuments = 0,
  searchQuestionDocuments = 0;

if (process.argv[2]) {
  const searchRoot = await local(process.argv[2]);
  const pointerPath = join(searchRoot, "search-data", "catalog.json");
  const pointerBytes = await readFile(pointerPath);
  const pointer = pointerSchema.parse(
    JSON.parse(pointerBytes.toString("utf8")),
  );
  assert.equal(pointer.channel, "test");
  const manifestBytes = await readFile(
    join(searchRoot, location(pointer.manifest)),
  );
  const manifest = manifestSchema.parse(
    await verifySearchBytes(new Uint8Array(manifestBytes), pointer.manifest),
  );
  assert.equal(manifest.channel, "test");
  const shards = new Map([[pointer.manifest.sha256, pointer.manifest]]);
  for (const segment of manifest.segments)
    for (const shard of [
      ...segment.documents,
      ...Object.values(segment.buckets),
    ])
      shards.set(shard.sha256, shard);
  const files = shards.size + 1;
  const bytes = [...shards.values()].reduce(
    (sum, item) => sum + item.bytes,
    pointerBytes.length,
  );
  searchFiles = files;
  searchBytes = bytes;
  searchDocuments = manifest.segments.reduce(
    (total, segment) => total + segment.count,
    0,
  );
  searchQuestionDocuments = manifest.segments
    .filter(({ kind }) => kind === "question")
    .reduce((total, segment) => total + segment.count, 0);
  const largest = Math.max(
    pointerBytes.length,
    ...[...shards.values()].map((item) => item.bytes),
  );
  console.log(
    JSON.stringify({
      syntheticSearchActive: {
        ...assessStaticBudget(files, largest),
        bytes,
        segments: manifest.segments.length,
        searchDocuments,
        searchQuestionDocuments,
        plusProductFiles: files + product.files,
      },
    }),
  );
}

if (process.argv[3]) {
  const path = await local(process.argv[3]);
  const rows = (await readFile(path, "utf8"))
    .split(/\r?\n/u)
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line))
    .filter((row) => row.partition)
    .map((row) => row.partition);
  assert(
    rows.length &&
      rows.every((row, index) =>
        index === 0 ? row.first === 0 : row.first === rows[index - 1].through,
      ),
  );
  const sum = (key: string) =>
    rows.reduce((total, row) => total + Number(row[key] ?? 0), 0);
  const questions = sum("count"),
    bankFiles = sum("bankFiles"),
    snapshotFiles = sum("shardFiles") + rows.length;
  const snapshotBytes = sum("shardBytes") + sum("manifestBytes");
  console.log(
    JSON.stringify({
      partitionedSynthetic: {
        questions,
        partitions: rows.length,
        bankFiles,
        bankBytes: sum("bankBytes"),
        snapshotFiles,
        snapshotBytes,
        manifestFiles: rows.length,
        manifestBytes: sum("manifestBytes"),
        measuredFiles: bankFiles + snapshotFiles,
        productPlusMeasuredFiles: product.files + bankFiles + snapshotFiles,
        individualQuestionFragmentMinimumFiles: questions,
        note: "Question-bank index and verified release shards were written. Individual question, feedback and media HTML or asset files at this scale are additional; no combined product deployment was built.",
      },
    }),
  );
  if (process.argv[4]) {
    const bankLog = await local(process.argv[4]);
    const bank = (await readFile(bankLog, "utf8"))
      .split(/\r?\n/u)
      .filter((line) => line.startsWith("{"))
      .map((line) => JSON.parse(line))
      .findLast((row) => row.catalogFits !== undefined);
    assert(bank?.catalogFits && bank.syntheticQuestions === questions);
    const combinedFiles =
      product.files + searchFiles + snapshotFiles + bank.files;
    console.log(
      JSON.stringify({
        syntheticCombinedModel: {
          questions,
          productFiles: product.files,
          searchFiles,
          searchDocuments,
          searchQuestionDocuments,
          snapshotFiles,
          bankFiles: bank.files,
          combinedFiles,
          combinedBytes:
            product.bytes + searchBytes + snapshotBytes + bank.bytes,
          fileHeadroom: assessStaticBudget(combinedFiles, 0).headroomFiles,
          additionalIndividualFragments: questions - 1,
          note: "Projection from actually measured separate outputs; excludes raw bank intermediary files, other individual fragments and additional feedback/media. No combined deployment was performed.",
        },
      }),
    );
  }
}
