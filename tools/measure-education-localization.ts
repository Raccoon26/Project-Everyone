import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { lstat, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, join, resolve, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import { chromium, firefox, webkit } from "@playwright/test";
import { fingerprint } from "../packages/content-schema/src/canonical.ts";
import {
  identity,
  type Registry,
  type ContentRecord,
} from "../packages/content-schema/src/model.ts";
import type { PublicRecord } from "../packages/content-schema/src/publication.ts";
import { publication } from "../packages/content-schema/src/publication.ts";
import { validateRegistry } from "../packages/content-schema/src/validation.ts";
import { checkedDirectory } from "../packages/content-schema/src/snapshot.ts";
import { buildBank } from "../packages/assessment-engine/src/bank.ts";
import { gradingProjection } from "../packages/assessment-engine/src/grading/projection.ts";
import type { Feedback } from "../packages/assessment-engine/src/grading/evaluate.ts";
import { compare } from "../packages/assessment-engine/src/grading/evaluators.ts";
import { direction } from "../packages/localization/src/messages.ts";

// Only explicit, unpublished question candidates are rendered, in an isolated
// ignored directory. Never feed these private views into the product build.
const { values } = parseArgs({
  options: { question: { type: "string" }, directory: { type: "string" } },
});
assert(
  values.question && values.directory,
  "Specify --question ID@revision and --directory inside .content-store",
);
const store = await checkedDirectory(".content-store");
const directory = resolve(values.directory);
assert(
  directory.startsWith(store + (process.platform === "win32" ? "\\" : "/")),
  "Use a private project directory",
);
// Require a new directory under an already checked parent. This prevents an
// accidental rebuild from overwriting a user's earlier private review files.
await checkedDirectory(dirname(directory));
await mkdir(directory);
await checkedDirectory(directory);
const dbFile = resolve(store, "dev20-authoring/editorial.sqlite");
const info = await lstat(dbFile);
assert(
  info.isFile() &&
    info.nlink === 1 &&
    !info.isSymbolicLink() &&
    (await realpath(dbFile)) === dbFile,
);
const db = new DatabaseSync(dbFile, { readOnly: true });
let registry: Registry;
try {
  const controls = JSON.parse(
    String(db.prepare("SELECT body FROM controls WHERE slot=1").get()?.body),
  );
  const records = db
    .prepare("SELECT body FROM records ORDER BY id,revision")
    .all()
    .map(({ body }) => JSON.parse(String(body)) as ContentRecord);
  registry = validateRegistry(
    { ...controls, records },
    "private localization review",
  );
} finally {
  db.close();
}
const asOf = new Date().toISOString().slice(0, 10);
const release = publication(registry, {
  id: "lq03-private-check",
  asOf,
  channel: "public",
});
const privateRecords: PublicRecord[] = registry.records.map((row) => ({
  ...row,
  fingerprint: fingerprint(row),
  sources: [],
}));
const fixed = buildBank(privateRecords, asOf).fixed.find(
  (row) => identity(row.row.key) === values.question,
);
assert(
  fixed && fixed.prompts.length === registry.locales.length,
  "Expected one exact question candidate per registered locale",
);
assert(
  !release.records.some((row) => identity(row) === values.question),
  "Selected private question cannot already be in the public release",
);
const feedback = gradingProjection(privateRecords, [fixed], asOf)[0];
assert(feedback);
assert.equal(
  (feedback.feedbackVariants?.length ?? 0) + 1,
  registry.locales.length,
);
const { model, policies } = feedback.bundle;
const rule = policies[0]!.policy.rule;
assert.equal(rule.kind, "choice");
let gradingChecks = 0;
for (const prompt of fixed.prompts) {
  const order = prompt.choices!.map(({ id }) => id).reverse();
  for (const id of order) {
    const result = compare(
      prompt,
      { kind: "choice", ids: [id] },
      model,
      rule,
      1,
      order,
    );
    assert(
      "earned" in result &&
        result.earned === Number(model.choices!.includes(id)),
    );
    gradingChecks++;
  }
  const explanation =
    prompt.locale === feedback.feedback.locale
      ? feedback.feedback
      : feedback.feedbackVariants!.find((row) => row.locale === prompt.locale);
  assert(
    explanation &&
      explanation.content.steps.length ===
        feedback.feedback.content.steps.length,
  );
}
const views = join(directory, "question.json");
const explanations = join(directory, "feedback.json");
await writeFile(views, JSON.stringify([fixed]));
await writeFile(explanations, JSON.stringify([feedback]));
const config = join(directory, "astro.config.mjs");
const root = resolve("apps/web");
const privatePath = relative(root, directory).replaceAll("\\", "/");
await mkdir(join(directory, "src"));
await writeFile(
  config,
  `export default { output: 'static', srcDir: ${JSON.stringify(privatePath + "/src")}, publicDir: ${JSON.stringify(privatePath + "/public")}, outDir: ${JSON.stringify(privatePath + "/dist")}, cacheDir: ${JSON.stringify(privatePath + "/cache")}, devToolbar: {enabled:false}, vite: {define: {__LOCALIZATION_PREVIEW__: 'true', __LOCALE_ROUTES__: ${JSON.stringify(JSON.stringify(registry.locales))}, __LEARNING_MEDIA_FILES__: '[]'}}, integrations: [{name:'private-exact-review',hooks:{'astro:config:setup':({injectRoute})=>{injectRoute({pattern:'/question/[id]',entrypoint:new URL(${JSON.stringify(pathToFileURL(join(root, "src/assessment/Fragment.astro")).href)})});injectRoute({pattern:'/feedback/[id]',entrypoint:new URL(${JSON.stringify(pathToFileURL(join(root, "src/assessment/Feedback.astro")).href)})});}}}] };\n`,
);
const buildStarted = performance.now();
execFileSync(
  process.execPath,
  [
    join(root, "node_modules/astro/bin/astro.mjs"),
    "build",
    "--config",
    privatePath + "/astro.config.mjs",
  ],
  {
    cwd: root,
    env: {
      ...process.env,
      ASTRO_TELEMETRY_DISABLED: "1",
      QUESTION_REVIEW_VIEWS: views,
      GRADING_REVIEW_VIEWS: explanations,
    },
    stdio: ["ignore", "ignore", "inherit"],
  },
);
const buildMs = Math.round(performance.now() - buildStarted);
const outputs = join(directory, "dist");
const results = [];
for (const browserType of [chromium, firefox, webkit]) {
  const browser = await browserType.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 320, height: 800 },
    });
    await page.route(/^https?:/u, (route) => route.abort());
    await page.goto(pathToFileURL(join(outputs, "question/1/index.html")).href);
    assert.equal(
      await page.locator("[data-bank-variant]").count(),
      registry.locales.length,
    );
    for (const prompt of fixed.prompts) {
      const section = page.locator(
        `[data-bank-variant][lang="${prompt.locale}"]`,
      );
      assert.equal(await section.getAttribute("dir"), direction(prompt.locale));
      assert.equal((await section.innerText()).trim(), prompt.prompt.trim());
      const metadata = JSON.parse(
        (await section.getAttribute("data-bank-variant"))!,
      );
      assert.deepEqual(metadata.choices, prompt.choices);
    }
    for (const prompt of fixed.prompts) {
      const suffix = prompt.translation
        ? "-" + prompt.locale.toLowerCase()
        : "";
      const expected: Feedback = prompt.translation
        ? feedback.feedbackVariants!.find(
            (row) => row.locale === prompt.locale,
          )!
        : feedback.feedback;
      await page.goto(
        pathToFileURL(join(outputs, `feedback/1${suffix}/index.html`)).href,
      );
      const section = page.locator("[data-gr-feedback]");
      assert.equal(await section.getAttribute("lang"), prompt.locale);
      assert.equal(await section.getAttribute("dir"), direction(prompt.locale));
      assert.equal(
        (
          await section.locator('[data-gr-content="answer"]').innerText()
        ).trim(),
        expected.content.answer.trim(),
      );
      assert.deepEqual(
        await section.locator('[data-gr-content="steps"] > li').allInnerTexts(),
        expected.content.steps,
      );
    }
    results.push({
      browser: browserType.name(),
      version: browser.version(),
      questionVariants: fixed.prompts.length,
      feedbackVariants: fixed.prompts.length,
    });
  } finally {
    await browser.close();
  }
}
// Re-read the projected data so measurement evidence contains only counts.
const outputBytes =
  (await readFile(views)).byteLength +
  (await readFile(explanations)).byteLength;
console.log(
  JSON.stringify(
    {
      buildMs,
      gradingChecks,
      results,
      outputBytes,
      localeCount: registry.locales.length,
      publicRecords: release.records.length,
      peakRssKiB: process.resourceUsage().maxRSS,
    },
    null,
    2,
  ),
);
