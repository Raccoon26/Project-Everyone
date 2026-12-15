import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  activateRelease,
  stageRelease,
} from "../packages/content-schema/src/snapshot.ts";
import { validateRegistry } from "../packages/content-schema/src/validation.ts";
import { mediaFilename } from "../packages/content-schema/src/media.ts";
import { checkMediaFile } from "./media-files.ts";
import { mediaRecords } from "../tests/fixtures/media.ts";
import { testRaster, testTone } from "../tests/fixtures/media-bytes.ts";
import { textbookFixture, testSignals } from "../tests/fixtures/learning.ts";
import { buildOffline } from "./build-offline.mjs";
import { buildReviewSearch } from "./build-search.ts";

const root = await mkdtemp(join(tmpdir(), "project-everyone-learning-"));
const web = fileURLToPath(new URL("../apps/web/", import.meta.url));
try {
  const image = await testRaster();
  const tone = testTone();
  const source = join(root, "media-input");
  await mkdir(source);
  for (const asset of [image, tone])
    await writeFile(join(source, mediaFilename(asset.file)), asset.bytes);
  const fixture = textbookFixture((disciplines) =>
    mediaRecords(disciplines, image.file, tone.file),
  );
  const registry = validateRegistry(fixture.registry);
  const candidate = await stageRelease(root, registry, fixture.release, {
    readMedia: async (record) => (await checkMediaFile(source, record)).bytes,
  });
  const media = candidate.manifest.media ?? [];
  await activateRelease(root, fixture.release.id, registry, "test");
  console.log(
    "Learning review snapshot: " +
      candidate.manifest.files.length +
      " shards; " +
      candidate.manifest.files.reduce((bytes, file) => bytes + file.bytes, 0) +
      " bytes",
  );
  execFileSync(
    process.execPath,
    [
      join(web, "node_modules/astro/bin/astro.mjs"),
      "build",
      "--config",
      "astro.learning-review.config.mjs",
    ],
    {
      cwd: web,
      env: {
        ...process.env,
        LEARNING_REVIEW_STORE: root,
        LEARNING_MEDIA_FILES: JSON.stringify(media.map(mediaFilename)),
        LEARNING_REVIEW_SIGNALS: JSON.stringify(testSignals),
        LEARNING_REVIEW_REPLACEMENTS: JSON.stringify(
          registry.replacements.map(({ from, to }) => ({ from, to })),
        ),
      },
      stdio: "inherit",
    },
  );
  const destination = join(web, "dist-learning-review", "learning-media");
  await cp(join(candidate.path, "media"), destination, {
    recursive: true,
    force: false,
    errorOnExist: true,
  });
  await writeFile(join(destination, "manifest.json"), JSON.stringify(media));
  const search = await buildReviewSearch({
    root: join(web, "dist-learning-review"),
    store: root,
    policy: { channel: "test" },
    replacements: registry.replacements,
  });
  console.log(
    "Offline review:",
    await buildOffline(join(web, "dist-learning-review"), {
      review: true,
      release: fixture.release.id,
      search,
    }),
  );
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
