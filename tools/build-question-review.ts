import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sha256 } from "../packages/content-schema/src/canonical.ts";
import {
  activateRelease,
  inspectActiveSnapshot,
  stageRelease,
} from "../packages/content-schema/src/snapshot.ts";
import {
  audioFile,
  mediaFilename,
  rasterFile,
} from "../packages/content-schema/src/media.ts";
import { validateRegistry } from "../packages/content-schema/src/validation.ts";
import { buildBank } from "../packages/assessment-engine/src/bank.ts";
import type {
  BankCatalog,
  IndexPage,
  Locator,
} from "../packages/assessment-engine/src/contracts.ts";
import { prepareRule } from "../packages/assessment-engine/src/generate.ts";
import type { PublicRecord } from "../packages/content-schema/src/publication.ts";
import { textbookFixture } from "../tests/fixtures/learning.ts";
import { questionRecords } from "../tests/fixtures/questions.ts";
import { testRaster, testTone } from "../tests/fixtures/media-bytes.ts";
import { checkMediaFile } from "./media-files.ts";

const started = performance.now();
const root = await mkdtemp(join(tmpdir(), "project-everyone-questions-"));
const web = fileURLToPath(new URL("../apps/web/", import.meta.url));
const out = join(web, "dist-question-review");
const request = {
  channel: "test",
  id: "question-review",
  asOf: "2026-06-01",
} as const;
const pageSize = 64;
function describe(path: string, bytes: Buffer): Locator {
  if (bytes.length > 512 * 1024)
    throw new Error("Split an oversized question asset: " + path);
  return { path, sha256: sha256(bytes), bytes: bytes.length };
}

try {
  const raster = await testRaster();
  const tone = testTone();
  const source = join(root, "inputs");
  await mkdir(source);
  for (const asset of [raster, tone])
    await writeFile(join(source, mediaFilename(asset.file)), asset.bytes);
  const { registry: raw } = textbookFixture((disciplines) =>
    questionRecords(disciplines, raster.file, tone.file),
  );
  const registry = validateRegistry(raw);
  const snapshot = await stageRelease(root, registry, request, {
    readMedia: async (entry) => (await checkMediaFile(source, entry)).bytes,
  });
  await activateRelease(root, request.id, registry, "test");
  const projected: PublicRecord[] = [];
  const verified = await inspectActiveSnapshot(
    root,
    "test",
    (_shard, items) => {
      projected.push(...items);
    },
  );
  if (!verified || verified.manifest.releaseId !== request.id)
    throw new Error("Unverified question release");
  const bank = buildBank(projected, request.asOf);
  await Promise.all(bank.rules.map(prepareRule));
  const views = join(root, "views.json");
  await writeFile(views, JSON.stringify(bank.fixed));
  const names = new Set(
    bank.fixed.flatMap(({ media }) =>
      media.flatMap((entry) => {
        const file =
          entry.kind === "audio"
            ? audioFile.safeParse(entry.data.file).data
            : entry.kind === "image"
              ? rasterFile.safeParse(entry.data.file).data
              : undefined;
        return file ? [mediaFilename(file)] : [];
      }),
    ),
  );
  const media = (snapshot.manifest.media ?? []).filter((file) =>
    names.has(mediaFilename(file)),
  );
  execFileSync(
    process.execPath,
    [
      join(web, "node_modules/astro/bin/astro.mjs"),
      "build",
      "--config",
      "astro.question-review.config.mjs",
    ],
    {
      cwd: web,
      env: {
        ...process.env,
        LEARNING_REVIEW_STORE: root,
        QUESTION_REVIEW_VIEWS: views,
        LEARNING_MEDIA_FILES: JSON.stringify(media.map(mediaFilename)),
      },
      stdio: "inherit",
    },
  );
  const mediaOutput = join(out, "learning-media");
  await mkdir(mediaOutput, { recursive: true });
  for (const file of media) {
    const name = mediaFilename(file);
    await cp(join(snapshot.path, "media", name), join(mediaOutput, name), {
      force: false,
      errorOnExist: true,
    });
  }
  await writeFile(join(mediaOutput, "manifest.json"), JSON.stringify(media));
  await mkdir(join(out, "question-bank", "pages"), { recursive: true });
  const catalog: BankCatalog = {
    version: 1,
    release: request.id,
    indices: {},
    disciplines: Object.entries(bank.labels)
      .filter(([key]) => key.startsWith("discipline:"))
      .map(([id, title]) => ({ id, title })),
  };
  let pageId = 0;
  for (const [index, item] of bank.fixed.entries()) {
    const path = "/question-bank/items/" + (index + 1) + "/";
    const file = await readFile(join(out, path, "index.html"));
    if (/DEV07_(?:PRIVATE|RESTRICTED|ANSWER_ONLY)/u.test(file.toString("utf8")))
      throw new Error("Restricted question projection");
    item.row.fragment = describe(path, file);
  }
  const all = { fixed: bank.fixed.map(({ row }) => row), rules: bank.rules };
  for (const group of ["all", ...catalog.disciplines.map(({ id }) => id)]) {
    const rows =
      group === "all"
        ? all.fixed
        : all.fixed.filter(({ facets }) => facets.disciplines.includes(group));
    const rules =
      group === "all"
        ? all.rules
        : all.rules.filter(({ facets }) => facets.disciplines.includes(group));
    const index: Locator[] = [];
    const count = Math.max(rows.length, rules.length);
    for (let offset = 0; offset < count; offset += pageSize) {
      const fixed = rows.slice(offset, offset + pageSize);
      const activeRules = rules.slice(offset, offset + pageSize);
      const labels: Record<string, string> = {};
      for (const { facets } of [...fixed, ...activeRules]) {
        for (const key of [
          ...facets.topics,
          ...facets.courses,
          ...facets.units,
          ...facets.curricula,
          ...facets.exams,
        ])
          labels[key.id] = bank.labels[key.id] ?? key.id;
      }
      const data: IndexPage = { fixed, rules: activeRules, labels };
      const path = "/question-bank/pages/" + ++pageId + ".json";
      const bytes = Buffer.from(JSON.stringify(data));
      await writeFile(join(out, path), bytes);
      index.push(describe(path, bytes));
    }
    const directories: Locator[] = [];
    for (let offset = 0; offset < index.length; offset += pageSize) {
      const path = "/question-bank/pages/" + ++pageId + ".json";
      const bytes = Buffer.from(
        JSON.stringify(index.slice(offset, offset + pageSize)),
      );
      await writeFile(join(out, path), bytes);
      directories.push(describe(path, bytes));
    }
    catalog.indices[group] = { pages: index.length, directories };
  }
  await writeFile(
    join(out, "question-bank", "catalog.json"),
    JSON.stringify(catalog),
  );
  console.log(
    JSON.stringify({
      fixed: bank.fixed.length,
      rules: bank.rules.length,
      indices: pageId,
      milliseconds: Math.round(performance.now() - started),
      maxRssKiB: process.resourceUsage().maxRSS,
    }),
  );
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
