import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildOffline } from "./build-offline.mjs";
import { buildPrintCatalog } from "./build-print-catalog.ts";
import { printingRecords } from "../tests/fixtures/printing.ts";
import { buildReviewSearch } from "./build-search.ts";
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
import { gradingProjection } from "../packages/assessment-engine/src/grading/projection.ts";
import { gradingRecords } from "../tests/fixtures/grading.ts";
import { questionRecords } from "../tests/fixtures/questions.ts";
import { knowledgeRecords } from "../tests/fixtures/knowledge.ts";
import { labRecords } from "../tests/fixtures/laboratory.ts";
import { educationRecords } from "../tests/fixtures/education.ts";
import {
  projectEducation,
  writeEducation,
} from "../packages/content-schema/src/education-build.ts";
import { testRaster, testTone } from "../tests/fixtures/media-bytes.ts";
import { checkMediaFile } from "./media-files.ts";

const started = performance.now();
const root = await mkdtemp(join(tmpdir(), "project-everyone-questions-"));
const web = fileURLToPath(new URL("../apps/web/", import.meta.url));
const grading = process.argv.includes("--grading");
const out = join(web, grading ? "dist-grading-review" : "dist-question-review");
const request = {
  channel: "test",
  id: grading ? "grading-review" : "question-review",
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
  const { registry: raw } = textbookFixture((disciplines, existing) => {
    if (!grading) return questionRecords(disciplines, raster.file, tone.file);
    const bank = gradingRecords(disciplines, raster.file, tone.file, true);
    const education = educationRecords(disciplines, [...existing, ...bank]);
    const labs = labRecords(disciplines, [...existing, ...bank]);
    const comparison = education.find(
      ({ id, revision }) => id === "curriculum:dev18-kr" && revision === 2,
    )!;
    const quadratic = labs.find(
      ({ id, revision }) => id === "experiment:lab-quadratic" && revision === 2,
    )!;
    quadratic.links = [
      ...quadratic.links,
      {
        role: "curriculum",
        target: { id: comparison.id, revision: comparison.revision },
      },
    ];
    return [
      ...bank,
      ...knowledgeRecords(disciplines),
      ...labs,
      ...education,
      ...printingRecords(disciplines),
    ];
  });
  if (grading) {
    raw.countries.push("KR", "CA");
    raw.subdivisions.push({ code: "CA-QC", parent: "CA" });
  }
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
  const education = grading
    ? await writeEducation(root, projectEducation(projected))
    : undefined;
  const bank = buildBank(projected, request.asOf);
  await Promise.all(bank.rules.map(prepareRule));
  const views = join(root, "views.json");
  await writeFile(views, JSON.stringify(bank.fixed));
  const gradingViews = grading
    ? gradingProjection(projected, bank.fixed, request.asOf)
    : [];
  const feedbackViews = join(root, "feedback.json");
  if (grading) await writeFile(feedbackViews, JSON.stringify(gradingViews));
  const names = new Set(
    [...bank.fixed, ...gradingViews.flatMap((item) => item ?? [])].flatMap(
      ({ media }) =>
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
        EDUCATION_INDEX: JSON.stringify(education?.index ?? null),
        EDUCATION_AS_OF: request.asOf,
        ...(grading
          ? {
              LEARNING_REVIEW_REPLACEMENTS: JSON.stringify(
                registry.replacements.map(({ from, to }) => ({ from, to })),
              ),
            }
          : {}),
        QUESTION_REVIEW_VIEWS: views,
        GRADING_REVIEW_VIEWS: grading ? feedbackViews : "",
        LEARNING_MEDIA_FILES: JSON.stringify(media.map(mediaFilename)),
      },
      stdio: "inherit",
    },
  );
  if (education)
    await cp(join(root, "education-data"), join(out, "education-data"), {
      recursive: true,
    });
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
    ...(grading ? { asOf: request.asOf } : {}),
    indices: {},
    disciplines: Object.entries(bank.labels)
      .filter(([key]) => key.startsWith("discipline:"))
      .map(([id, title]) => ({ id, title })),
  };
  let pageId = 0;
  const shared = new Map<string, Locator>();
  for (const [index, item] of bank.fixed.entries()) {
    const path = "/question-bank/items/" + (index + 1) + "/";
    const file = await readFile(join(out, path, "index.html"));
    if (/DEV07_(?:PRIVATE|RESTRICTED|ANSWER_ONLY)/u.test(file.toString("utf8")))
      throw new Error("Restricted question projection");
    item.row.fragment = describe(path, file);
    if (item.row.stimulus) {
      const key = item.row.stimulus.id + "@" + item.row.stimulus.revision;
      const alternative = "/question-bank/items/exam-" + (index + 1) + "/";
      item.row.assessmentFragment = describe(
        alternative,
        await readFile(join(out, alternative, "index.html")),
      );
      if (!shared.has(key)) {
        const address = "/question-bank/items/shared-" + (index + 1) + "/";
        shared.set(
          key,
          describe(address, await readFile(join(out, address, "index.html"))),
        );
      }
      item.row.stimulusFragment = shared.get(key);
    }
  }
  if (grading) {
    await mkdir(join(out, "grading-bank", "models"), { recursive: true });
    await mkdir(join(out, "grading-bank", "hints"), { recursive: true });
    const checked = (bytes: Buffer) => {
      if (
        /DEV07_(?:PRIVATE|RESTRICTED|ANSWER_ONLY)/u.test(bytes.toString("utf8"))
      )
        throw new Error("Restricted grading projection");
      return bytes;
    };
    async function emit(path: string, content: unknown) {
      const bytes = checked(Buffer.from(JSON.stringify(content)));
      await writeFile(join(out, path), bytes);
      return describe(path, bytes);
    }
    for (const [index, item] of gradingViews.entries()) {
      if (!item) continue;
      const id = index + 1;
      const feedbackPath = "/grading-bank/feedback/" + id + "/";
      const feedback = describe(
        feedbackPath,
        checked(await readFile(join(out, feedbackPath, "index.html"))),
      );
      const feedbackVariants = Object.fromEntries(
        await Promise.all(
          (item.feedbackVariants ?? []).map(async (variant) => {
            const path =
              "/grading-bank/feedback/" +
              id +
              "-" +
              variant.locale.toLowerCase() +
              "/";
            return [
              variant.locale,
              {
                file: describe(
                  path,
                  checked(await readFile(join(out, path, "index.html"))),
                ),
                translation: variant.translation!,
              },
            ];
          }),
        ),
      );
      bank.fixed[index]!.row.assessmentPolicies = item.bundle.policies.map(
        ({ key, context }) => ({ key, ...context }),
      );
      bank.fixed[index]!.row.gradingAssets = {
        bundle: await emit("/grading-bank/models/" + id + ".json", item.bundle),
        feedback,
        ...(Object.keys(feedbackVariants).length ? { feedbackVariants } : {}),
        study: item.bundle.policies[0]?.policy.reveal === "study",
        alternatives: item.bundle.policies
          .slice(1)
          .map(({ title, key }) => ({ label: title, key })),
        hints: item.hints.length
          ? await emit("/grading-bank/hints/" + id + ".json", item.hints)
          : undefined,
      };
    }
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
    catalog.indices[group] = {
      pages: index.length,
      directories,
      first: index[0],
    };
  }
  const lookup = [
    ...all.fixed.map(
      ({ key }, index) => [key.id, Math.floor(index / pageSize) + 1] as const,
    ),
    ...all.rules.map(
      ({ key }, index) => [key.id, Math.floor(index / pageSize) + 1] as const,
    ),
  ].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  catalog.reviewLookup = [];
  for (let offset = 0; offset < lookup.length; offset += 1024) {
    const batch = lookup.slice(offset, offset + 1024);
    const path = "/question-bank/pages/" + ++pageId + ".json";
    const bytes = Buffer.from(JSON.stringify(Object.fromEntries(batch)));
    await writeFile(join(out, path), bytes);
    catalog.reviewLookup.push({
      through: batch.at(-1)![0],
      file: describe(path, bytes),
    });
  }
  await writeFile(
    join(out, "question-bank", "catalog.json"),
    JSON.stringify(catalog),
  );
  const search = await buildReviewSearch({
    root: out,
    store: root,
    policy: { channel: "test" },
    replacements: registry.replacements,
    fixed: bank.fixed,
    rules: bank.rules,
  });
  if (grading) await buildPrintCatalog(out, request.id, projected);
  console.log(
    "Offline review:",
    await buildOffline(out, {
      review: true,
      release: request.id,
      question: true,
      grading,
      education: education?.packs,
      search,
    }),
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
