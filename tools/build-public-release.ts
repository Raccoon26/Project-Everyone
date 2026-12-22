import { execFileSync } from "node:child_process";
import { cp, mkdir, writeFile, realpath } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import {
  authorizedContent,
  readEditorialRegistry,
  readPublicationAuthority,
} from "./authorized-content.ts";
import { buildBank } from "../packages/assessment-engine/src/bank.ts";
import { gradingProjection } from "../packages/assessment-engine/src/grading/projection.ts";
import { prepareRule } from "../packages/assessment-engine/src/generate.ts";
import { mediaFilename } from "../packages/content-schema/src/media.ts";
import { canonical, sha256 } from "../packages/content-schema/src/canonical.ts";
import {
  projectEducation,
  writeEducation,
} from "../packages/content-schema/src/education-build.ts";
import { buildReviewSearch } from "./build-search.ts";
import { writeQuestionAssets } from "./build-question-assets.ts";
import { buildPrintCatalog } from "./build-print-catalog.ts";
import { buildOffline } from "./build-offline.mjs";
import { inventoryArtifact, verifyArtifact } from "./production-artifact.ts";
import { checkStaticLinks } from "./check-static-links.ts";

const root = resolve(import.meta.dirname, "..");
const { values } = parseArgs({
  options: {
    store: { type: "string" },
    database: { type: "string" },
    roles: { type: "string" },
    output: { type: "string" },
    "as-of": { type: "string" },
    origin: { type: "string" },
    rehearsal: { type: "boolean", default: false },
  },
});
const { store, database, roles, output, origin, rehearsal } = values;
const today = new Date().toISOString().slice(0, 10);
const asOf = values["as-of"] ?? today;
if ((asOf !== today && !rehearsal) || (rehearsal && origin))
  throw new Error(
    "Historical rehearsals require --rehearsal and cannot enable indexing",
  );
if (!store || !database || !roles || !output)
  throw new Error(
    "Use --store, --database, --roles and --output in the private project content store",
  );
const restricted = join(root, ".content-store") + sep;
const privatePath = (path: string) => {
  const absolute = resolve(path);
  if (!absolute.startsWith(restricted))
    throw new Error("Use project-private inputs and a new output directory");
  return absolute;
};
const storePath = privatePath(store),
  dbPath = privatePath(database),
  rolePath = privatePath(roles),
  work = privatePath(output);
for (const path of [storePath, dbPath, rolePath])
  if ((await realpath(path)) !== path)
    throw new Error("Symlinked release input");
const parent = resolve(work, "..");
if ((await realpath(parent)) !== parent)
  throw new Error("Symlinked output parent");
const authority = await readPublicationAuthority(rolePath, rehearsal);
const initial = await authorizedContent(
  storePath,
  await readEditorialRegistry(dbPath),
  asOf,
  authority,
);
const { snapshot, records, manifestHash, replacements } = initial;
if (
  !records.some((row) =>
    ["course", "unit", "concept", "question", "experiment"].includes(row.kind),
  )
)
  throw new Error("Initial candidate needs authorized educational content");
await mkdir(work, { recursive: false });
const contextPath = join(work, "build-context.json");
await writeFile(
  contextPath,
  JSON.stringify({
    store: storePath,
    database: dbPath,
    roles: rolePath,
    work,
    asOf,
    origin,
    rehearsal,
    manifestHash,
  }),
  { flag: "wx" },
);
const web = join(root, "apps/web");
execFileSync(
  process.execPath,
  [
    join(web, "node_modules/astro/bin/astro.mjs"),
    "build",
    "--config",
    "astro.public-release.config.mjs",
  ],
  {
    cwd: web,
    env: {
      ...process.env,
      PE_PUBLIC_BUILD_CONTEXT: contextPath,
      PE_ACCOUNT_ENABLED: "0",
      PE_PRIVACY_ENABLED: "0",
      DESIGN_SYSTEM_REVIEW: "0",
    },
    stdio: "inherit",
  },
);
const out = join(work, "dist"),
  bank = buildBank(records, snapshot.manifest.asOf);
await Promise.all(bank.rules.map(prepareRule));
const grades = gradingProjection(records, bank.fixed, snapshot.manifest.asOf);
const media = snapshot.manifest.media ?? [];
if (media.length) {
  await mkdir(join(out, "learning-media"), { recursive: true });
  for (const file of media) {
    const name = mediaFilename(file);
    await cp(
      join(snapshot.directory, "media", name),
      join(out, "learning-media", name),
      { force: false, errorOnExist: true },
    );
  }
  await writeFile(
    join(out, "learning-media", "manifest.json"),
    JSON.stringify(media),
  );
}
const request = {
  id: snapshot.manifest.releaseId,
  asOf: snapshot.manifest.asOf,
};
await writeQuestionAssets(out, request, bank, grades, true);
const policy = {
  channel: "public" as const,
  authorize: (manifest: typeof snapshot.manifest) =>
    sha256(canonical(manifest)) === manifestHash,
};
const search = await buildReviewSearch({
  root: out,
  store: storePath,
  policy,
  replacements,
  fixed: bank.fixed,
  rules: bank.rules,
});
const education = await writeEducation(out, projectEducation(records));
await buildPrintCatalog(out, request.id, records);
const offline = await buildOffline(out, {
  release: request.id,
  question: true,
  grading: true,
  search,
  education: education.packs,
});
const final = await authorizedContent(
  storePath,
  await readEditorialRegistry(dbPath),
  asOf,
  await readPublicationAuthority(rolePath, rehearsal),
);
if (final.manifestHash !== manifestHash)
  throw new Error("Active approval changed before candidate verification");
const artifact = await inventoryArtifact(out);
await verifyArtifact(out, artifact);
const linkCheck = checkStaticLinks(
  out,
  artifact.files.map(({ path }) => path),
  origin,
  true,
);
const forbidden =
  /(?:^|\/)(?:admin|privacy-review|foundation-check|progress-check|review-check|planning-check|design-system)(?:[/.]|$)/iu;
if (artifact.files.some(({ path }) => forbidden.test(path)))
  throw new Error("Review-only route in public artifact");
const metadata = {
  releaseId: request.id,
  asOf: request.asOf,
  approvedManifestHash: manifestHash,
  artifactHash: artifact.digest,
  approvedRecords: records.map(({ id, revision, fingerprint }) => ({
    id,
    revision,
    fingerprint,
  })),
  questions: bank.fixed.length,
  rules: bank.rules.length,
  files: artifact.totalFiles,
  bytes: artifact.totalBytes,
  offline,
  linkCheck,
  profile: "guest",
  rehearsal,
  origin: origin ?? null,
  deployed: false,
};
await writeFile(
  join(work, "manifest.json"),
  JSON.stringify(artifact, null, 2),
  { flag: "wx" },
);
await writeFile(
  join(work, "candidate.json"),
  JSON.stringify(metadata, null, 2),
  { flag: "wx" },
);
console.log(
  JSON.stringify({
    release: request.id,
    questions: bank.fixed.length,
    files: artifact.totalFiles,
    bytes: artifact.totalBytes,
    digest: artifact.digest,
    offline,
    linkCheck,
  }),
);
