import { defineConfig } from "astro/config";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { productConfig } from "./astro.config.mjs";
import {
  authorizedContent,
  readEditorialRegistry,
  readPublicationAuthority,
} from "../../tools/authorized-content.ts";
import { buildBank } from "../../packages/assessment-engine/src/bank.ts";
import { gradingProjection } from "../../packages/assessment-engine/src/grading/projection.ts";
import { mediaFilename } from "../../packages/content-schema/src/media.ts";
import {
  projectEducation,
  writeEducation,
} from "../../packages/content-schema/src/education-build.ts";

// Build-only inputs. Recheck the actual registry and operator role roster here
// so an environment flag or a public-shaped test artifact cannot authorize HTML.
const contextFile = process.env.PE_PUBLIC_BUILD_CONTEXT;
if (!contextFile) throw new Error("Use the approved-content build command");
const config = JSON.parse(await readFile(contextFile, "utf8"));
if (
  (config.asOf !== new Date().toISOString().slice(0, 10) &&
    !config.rehearsal) ||
  (config.rehearsal && config.origin)
)
  throw new Error("Invalid public build date or rehearsal origin");
const { snapshot, records, manifestHash, replacements } =
  await authorizedContent(
    config.store,
    await readEditorialRegistry(config.database),
    config.asOf,
    await readPublicationAuthority(config.roles, config.rehearsal),
  );
if (manifestHash !== config.manifestHash)
  throw new Error("Public release changed during build");
const root = resolve(config.work);
const bank = buildBank(records, snapshot.manifest.asOf);
const grades = gradingProjection(records, bank.fixed, snapshot.manifest.asOf);
process.env.QUESTION_REVIEW_VIEWS = join(root, "question-views.json");
process.env.GRADING_REVIEW_VIEWS = join(root, "grading-views.json");
await writeFile(process.env.QUESTION_REVIEW_VIEWS, JSON.stringify(bank.fixed), {
  flag: "wx",
});
await writeFile(process.env.GRADING_REVIEW_VIEWS, JSON.stringify(grades), {
  flag: "wx",
});
const education = await writeEducation(undefined, projectEducation(records));
export default defineConfig({
  ...productConfig({
    publicRelease: {
      store: config.store,
      manifestHash,
      knowledgeDirectory: join(root, "knowledge-data"),
    },
    publicOrigin: config.origin ?? null,
    learningReplacements: replacements,
    learningMediaFiles: (snapshot.manifest.media ?? []).map(mediaFilename),
    educationIndex: education.index,
    educationAsOf: snapshot.manifest.asOf,
  }),
  outDir: join(root, "dist"),
});
