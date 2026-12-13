import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  activateRelease,
  stageRelease,
} from "../packages/content-schema/src/snapshot.ts";
import { validateRegistry } from "../packages/content-schema/src/validation.ts";
import { textbookFixture, testSignals } from "../tests/fixtures/learning.ts";

const root = await mkdtemp(join(tmpdir(), "project-everyone-learning-"));
const web = fileURLToPath(new URL("../apps/web/", import.meta.url));
try {
  const fixture = textbookFixture();
  const registry = validateRegistry(fixture.registry);
  const candidate = await stageRelease(root, registry, fixture.release);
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
        LEARNING_REVIEW_SIGNALS: JSON.stringify(testSignals),
        LEARNING_REVIEW_REPLACEMENTS: JSON.stringify(
          registry.replacements.map(({ from, to }) => ({ from, to })),
        ),
      },
      stdio: "inherit",
    },
  );
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
