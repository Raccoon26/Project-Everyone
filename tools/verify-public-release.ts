import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { textbookFixture } from "../tests/fixtures/learning.ts";
import { gradingRecords } from "../tests/fixtures/grading.ts";
import { reviewed } from "../tests/fixtures/content-engine.ts";
import { testRaster, testTone } from "../tests/fixtures/media-bytes.ts";
import {
  identity,
  type ContentKey,
  type ContentRecord,
} from "../packages/content-schema/src/model.ts";
import { validateRegistry } from "../packages/content-schema/src/validation.ts";
import {
  stageRelease,
  activateRelease,
} from "../packages/content-schema/src/snapshot.ts";
import { editorialDatabase } from "../infrastructure/editorial/database.ts";
import { publicEligibility } from "../infrastructure/editorial/workspace.ts";
import { verifyArtifact, inventoryArtifact } from "./production-artifact.ts";

// Public-shaped synthetic records and role claims are restricted to a fresh,
// private rehearsal. The actual editorial store is never opened by this test.
const repo = resolve(import.meta.dirname, "..");
const privateStore = join(repo, ".content-store");
await mkdir(privateStore, { recursive: true });
const root = await mkdtemp(join(privateStore, "public-release-test-"));
try {
  const [raster, tone] = await Promise.all([testRaster(), testTone()]);
  const fixture = textbookFixture((disciplines) =>
    gradingRecords(disciplines, raster.file, tone.file),
  ).registry;
  const exact = new Map(fixture.records.map((row) => [identity(row), row]));
  const selected = new Map<string, ContentRecord>();
  function include(key: ContentKey) {
    if (selected.has(identity(key))) return;
    const row = exact.get(identity(key));
    assert(row);
    selected.set(identity(row), row);
    for (const { target } of row.links) include(target);
    for (const id of row.disciplines) include({ id, revision: 1 });
    if (row.previous) include(row.previous);
  }
  include({ id: "course:reader-math", revision: 1 });
  include({ id: "question:dev08-1", revision: 1 });
  const registry = validateRegistry({
    ...reviewed(
      [...selected.values()].map((row) => ({ ...row, origin: "authored" })),
      true,
    ),
    locales: fixture.locales,
    countries: fixture.countries,
    subdivisions: fixture.subdivisions,
  });
  const store = join(root, "store"),
    database = join(root, "fixture.sqlite"),
    roles = join(root, "roles.json"),
    output = join(root, "candidate");
  await mkdir(store);
  const release = {
    id: "public-release-synthetic-check",
    channel: "public" as const,
    asOf: "2026-06-01",
  };
  await stageRelease(store, registry, release, {
    authorized: (actor, role) => actor === "test-" + role,
    allowRecord: publicEligibility(registry),
    readMedia: async (row) => {
      const file = row.data.file as { sha256?: string };
      if (file.sha256 === raster.file.sha256) return raster.bytes;
      if (file.sha256 === tone.file.sha256) return tone.bytes;
      throw new Error("Unexpected fixture media");
    },
  });
  await activateRelease(store, release.id, registry, "public");
  editorialDatabase(database, registry).close();
  await writeFile(
    roles,
    JSON.stringify(
      ["reviewer", "expert", "publisher"].map((role) => ({
        actor: "test-" + role,
        role,
      })),
    ),
  );
  execFileSync(
    process.execPath,
    [
      join(repo, "tools/build-public-release.ts"),
      "--store",
      store,
      "--database",
      database,
      "--roles",
      roles,
      "--output",
      output,
      "--rehearsal",
      "--as-of",
      release.asOf,
    ],
    { cwd: repo, stdio: "inherit" },
  );
  const metadata = JSON.parse(
    await readFile(join(output, "candidate.json"), "utf8"),
  );
  assert.equal(metadata.releaseId, release.id);
  assert.equal(metadata.questions, 1);
  assert.equal(metadata.rehearsal, true);
  assert.equal(metadata.origin, null);
  assert.equal(metadata.deployed, false);
  assert(metadata.offline.packs > 0 && metadata.linkCheck.links > 0);
  const dist = join(output, "dist");
  const manifest = JSON.parse(
    await readFile(join(output, "manifest.json"), "utf8"),
  ) as Awaited<ReturnType<typeof inventoryArtifact>>;
  await verifyArtifact(dist, manifest);
  assert.equal(metadata.artifactHash, manifest.digest);
  assert(
    manifest.files.some(
      (row) => row.path === "courses/reader-math/textbook/index.html",
    ),
  );
  assert.match(
    await readFile(join(dist, "robots.txt"), "utf8"),
    /Disallow:\s*\//u,
  );
  // A public-shaped release must present its approved content as ordinary
  // practice. The synthetic warning belongs to the separate review route.
  assert.doesNotMatch(
    await readFile(join(dist, "en/practice/index.html"), "utf8"),
    /Local practice uses synthetic questions/u,
  );
  assert.doesNotMatch(
    await readFile(join(dist, "ko/practice/index.html"), "utf8"),
    /이 로컬 연습에는 합성 문제가 사용됩니다/u,
  );
  console.log(
    `Public release rehearsal verified: ${metadata.files} files, ${metadata.questions} synthetic question`,
  );
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
