import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildOffline } from "./build-offline.mjs";
import { buildPrintCatalog } from "./build-print-catalog.ts";
import { printingRecords } from "../tests/fixtures/printing.ts";
import { buildReviewSearch } from "./build-search.ts";
import { writeQuestionAssets } from "./build-question-assets.ts";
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
  const { indices: pageId } = await writeQuestionAssets(
    out,
    request,
    bank,
    gradingViews,
    grading,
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
