import { foundationLookup } from "./tri-language-foundations.ts";
import { checkOrderFeedback, checkOrderGrading } from "./tri-language-order.ts";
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
  options: {
    question: { type: "string" },
    directory: { type: "string" },
    "tri-stage": { type: "boolean" },
  },
});
assert(
  values.question && values.directory,
  "Specify --question ID@revision (comma-separated in --tri-stage) and --directory inside .content-store",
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
const requests = values.question.split(",");
assert(
  requests.length <= 24 &&
    requests.every((key) => /^[^@,\s]+@[1-9][0-9]*$/u.test(key)) &&
    new Set(requests).size === requests.length,
  "Expected up to 24 different exact questions",
);
assert(
  requests.length === 1 || values["tri-stage"],
  "Batch rendering is restricted to unpublished three-language drafts",
);
async function prepare(question: string) {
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
    if (values["tri-stage"]) {
      const stageFile = resolve(store, "tri-language/questions.sqlite");
      const stagedInfo = await lstat(stageFile);
      assert(
        stagedInfo.isFile() &&
          stagedInfo.nlink === 1 &&
          (await realpath(stageFile)) === stageFile,
      );
      const staged = new DatabaseSync(stageFile, { readOnly: true });
      try {
        const [id, revision] = question.split("@");
        const found = staged
          .prepare(
            "SELECT records FROM bundles WHERE id=? AND revision=? AND state='DRAFT'",
          )
          .get(id!, Number(revision));
        assert(found, "Explicit private staged candidate required");
        const batch = JSON.parse(String(found.records)) as Pick<
          Registry,
          "records" | "sources" | "rights"
        >;
        const records = new Map(
          batch.records.map((row) => [identity(row), row]),
        );
        const lookup = foundationLookup(db);
        const discipline = db.prepare(
          "SELECT body FROM records WHERE id=? ORDER BY revision DESC LIMIT 1",
        );
        for (const exact of (
          batch as { retained?: { id: string; revision: number }[] }
        ).retained ?? []) {
          const ref = lookup.get(exact.id, exact.revision);
          assert(ref, "Missing exact retained translation");
          const row = JSON.parse(String(ref.body)) as ContentRecord;
          assert(
            row.kind === "translation" && identity(row) === identity(exact),
          );
          records.set(identity(row), row);
        }
        const queue = [...records.values()];
        const key = { id: id!, revision: Number(revision) };
        if (!records.has(identity(key))) {
          const original = lookup.get(key.id, key.revision);
          assert(original);
          const entry = JSON.parse(String(original.body)) as ContentRecord;
          queue.push(entry);
          records.set(identity(entry), entry);
        }
        for (let i = 0; i < queue.length; i++) {
          const entry = queue[i]!;
          const refs = [
            ...entry.links.map((link) => link.target),
            ...(entry.previous ? [entry.previous] : []),
          ];
          for (const id of entry.disciplines) {
            const row = discipline.get(id);
            assert(row);
            const found = JSON.parse(String(row.body)) as ContentRecord;
            refs.push({ id: found.id, revision: found.revision });
          }
          for (const key of refs) {
            if (records.has(identity(key))) continue;
            const row = lookup.get(key.id, key.revision);
            assert(row);
            const record = JSON.parse(String(row.body)) as ContentRecord;
            records.set(identity(record), record);
            queue.push(record);
            assert(
              records.size <= 1024,
              "Private sample dependency window exceeded",
            );
          }
        }
        function control(name: string) {
          return JSON.parse(
            String(
              db
                .prepare(
                  "SELECT json_extract(body,?) value FROM controls WHERE slot=1",
                )
                .get("$." + name)?.value,
            ),
          );
        }
        registry = validateRegistry(
          {
            schemaVersion: 2,
            locales: control("locales"),
            countries: control("countries"),
            subdivisions: control("subdivisions"),
            licenses: control("licenses"),
            records: [...records.values()],
            sources: batch.sources,
            rights: batch.rights,
          },
          "private tri-language sample",
        );
      } finally {
        staged.close();
      }
    } else {
      const controls = JSON.parse(
        String(
          db.prepare("SELECT body FROM controls WHERE slot=1").get()?.body,
        ),
      );
      const records = db
        .prepare("SELECT body FROM records ORDER BY id,revision")
        .all()
        .map(({ body }) => JSON.parse(String(body)) as ContentRecord);
      registry = validateRegistry(
        { ...controls, records },
        "private localization review",
      );
    }
  } finally {
    db.close();
  }
  const expectedLocales = values["tri-stage"] ? 3 : registry.locales.length;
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
    (row) => identity(row.row.key) === question,
  );
  assert(
    fixed && fixed.prompts.length === expectedLocales,
    "Expected one exact question candidate per registered locale",
  );
  assert(
    !release.records.some((row) => identity(row) === question),
    "Selected private question cannot already be in the public release",
  );
  const feedback = gradingProjection(privateRecords, [fixed], asOf)[0];
  assert(feedback);
  assert.equal((feedback.feedbackVariants?.length ?? 0) + 1, expectedLocales);
  const { model, policies } = feedback.bundle;
  const policy = policies[0]!.policy;
  const rule = policy.rule;
  assert(
    fixed.row.facets.type === "order"
      ? values["tri-stage"] && rule.kind === "cells"
      : ["choice", "multiple", "numeric", "manual", "symbolic"].includes(
          rule.kind,
        ),
  );
  let gradingChecks = 0;
  for (const prompt of fixed.prompts) {
    const order = prompt.choices?.map(({ id }) => id).reverse() ?? [];
    const explanation =
      prompt.locale === feedback.feedback.locale
        ? feedback.feedback
        : feedback.feedbackVariants!.find(
            (row) => row.locale === prompt.locale,
          );
    assert(
      explanation &&
        explanation.content.steps.length ===
          feedback.feedback.content.steps.length,
    );
    if (rule.kind === "cells") {
      checkOrderFeedback(prompt, explanation, model, privateRecords);
      gradingChecks += checkOrderGrading(prompt, model, policy, order);
    } else if (rule.kind === "choice" || rule.kind === "multiple") {
      for (let mask = 1; mask < 1 << order.length; mask++) {
        const ids = order.filter((_, index) => Boolean(mask & (1 << index)));
        if (rule.kind === "choice" && ids.length !== 1) continue;
        const result = compare(
          prompt,
          { kind: "choice", ids },
          model,
          rule,
          1,
          order,
        );
        const correct =
          ids.length === model.choices!.length &&
          ids.every((id) => model.choices!.includes(id));
        assert("earned" in result && result.earned === Number(correct));
        gradingChecks++;
      }
    } else if (rule.kind === "numeric" || rule.kind === "symbolic") {
      for (const [value, score] of [
        [model.response, 1],
        [
          rule.kind === "symbolic"
            ? model.response + "+1"
            : String(Number(model.response) + 1),
          0,
        ],
      ] as const) {
        const result = compare(
          prompt,
          { kind: "text", value },
          model,
          rule,
          1,
          [],
        );
        assert("earned" in result && result.earned === score);
        gradingChecks++;
      }
    } else {
      const result = compare(
        prompt,
        { kind: "text", value: explanation.content.answer },
        model,
        rule,
        1,
        [],
      );
      assert("state" in result && result.state === "MANUAL_REVIEW_REQUIRED");
      gradingChecks++;
    }
  }
  return {
    fixed,
    feedback,
    expectedLocales,
    gradingChecks,
    publicRecords: release.records.length,
    locales: registry.locales,
  };
}
const projections = [];
for (const request of requests) projections.push(await prepare(request));
const { locales } = projections[0]!;
for (const view of projections) assert.deepEqual(view.locales, locales);
const views = join(directory, "question.json");
const explanations = join(directory, "feedback.json");
await writeFile(views, JSON.stringify(projections.map((p) => p.fixed)));
await writeFile(
  explanations,
  JSON.stringify(projections.map((p) => p.feedback)),
);
const config = join(directory, "astro.config.mjs");
const root = resolve("apps/web");
const privatePath = relative(root, directory).replaceAll("\\", "/");
await mkdir(join(directory, "src"));
await writeFile(
  config,
  `export default { output: 'static', srcDir: ${JSON.stringify(privatePath + "/src")}, publicDir: ${JSON.stringify(privatePath + "/public")}, outDir: ${JSON.stringify(privatePath + "/dist")}, cacheDir: ${JSON.stringify(privatePath + "/cache")}, devToolbar: {enabled:false}, vite: {define: {__LOCALIZATION_PREVIEW__: 'true', __LOCALE_ROUTES__: ${JSON.stringify(JSON.stringify(locales))}, __LEARNING_MEDIA_FILES__: '[]'}}, integrations: [{name:'private-exact-review',hooks:{'astro:config:setup':({injectRoute})=>{injectRoute({pattern:'/question/[id]',entrypoint:new URL(${JSON.stringify(pathToFileURL(join(root, "src/assessment/Fragment.astro")).href)})});injectRoute({pattern:'/feedback/[id]',entrypoint:new URL(${JSON.stringify(pathToFileURL(join(root, "src/assessment/Feedback.astro")).href)})});}}}] };\n`,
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
const reports = projections.map(() => ({
  results: [] as {
    browser: string;
    version: string;
    questionVariants: number;
    feedbackVariants: number;
  }[],
}));
for (const browserType of [chromium, firefox, webkit]) {
  const browser = await browserType.launch();
  try {
    for (const [
      index,
      { fixed, feedback, expectedLocales },
    ] of projections.entries()) {
      const page = await browser.newPage({
        viewport: { width: 320, height: 800 },
      });
      await page.route(/^https?:/u, (route) => route.abort());
      await page.goto(
        pathToFileURL(join(outputs, `question/${index + 1}/index.html`)).href,
      );
      assert.equal(
        await page.locator("[data-bank-variant]").count(),
        expectedLocales,
      );
      for (const prompt of fixed.prompts) {
        const section = page.locator(
          `[data-bank-variant][lang="${prompt.locale}"]`,
        );
        assert.equal(
          await section.getAttribute("dir"),
          direction(prompt.locale),
        );
        assert.equal(
          (await section.locator("[data-question-text]").innerText()).trim(),
          prompt.prompt.trim(),
        );
        if (
          values["tri-stage"] &&
          fixed.media.some((row) => row.kind === "diagram" && row.data.drawing)
        )
          assert(
            fixed.localizedDrawings,
            "Missing translated diagram in staged review",
          );
        if (fixed.localizedDrawings) {
          const expected: PublicRecord =
            fixed.localizedDrawings[prompt.locale] ?? fixed.media[0]!;
          assert.equal(expected.locale, prompt.locale);
          const figure = section.locator("figure[data-media-kind=diagram]");
          assert.equal(await figure.getAttribute("lang"), prompt.locale);
          const geometry = (record: PublicRecord) =>
            (record.data.drawing as { shapes: { label: string }[] }).shapes.map(
              (shape) => ({ ...shape, label: undefined }),
            );
          assert.deepEqual(geometry(expected), geometry(fixed.media[0]!));
          assert.ok(
            (await figure.innerText()).includes(
              String(
                (expected.data.drawing as { scaleNote: string }).scaleNote,
              ),
            ),
          );
          assert.equal(
            await figure.locator("svg").getAttribute("aria-label"),
            expected.data.alt,
          );
          assert.deepEqual(
            await figure.locator("svg g title").allTextContents(),
            (
              expected.data.drawing as { shapes: { label: string }[] }
            ).shapes.map((s) => s.label),
          );
          assert.ok(
            (await figure.innerText()).includes(
              String(expected.data.description),
            ),
          );
        }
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
          pathToFileURL(
            join(outputs, `feedback/${index + 1}${suffix}/index.html`),
          ).href,
        );
        const section = page.locator("[data-gr-feedback]");
        assert.equal(await section.getAttribute("lang"), prompt.locale);
        assert.equal(
          await section.getAttribute("dir"),
          direction(prompt.locale),
        );
        assert.equal(
          (
            await section.locator('[data-gr-content="answer"]').innerText()
          ).trim(),
          expected.content.answer.trim(),
        );
        assert.deepEqual(
          await section
            .locator('[data-gr-content="steps"] > li')
            .allInnerTexts(),
          expected.content.steps,
        );
        if (prompt.type === "order") {
          assert.equal(
            (
              await section.locator('[data-gr-content="idea"]').innerText()
            ).trim(),
            expected.content.keyIdea.trim(),
          );
          const misconceptions = section.locator("[data-gr-misconception]");
          const expectedErrors = expected.content.misconceptions ?? [];
          assert.equal(await misconceptions.count(), expectedErrors.length);
          for (const [index, item] of expectedErrors.entries()) {
            const block = misconceptions.nth(index);
            assert.equal(
              await block.getAttribute("data-gr-misconception"),
              item.code,
            );
            assert.equal((await block.innerText()).trim(), item.text.trim());
          }
        }
        if (expected.rubric) {
          const rubric = section.locator('[data-gr-content="rubric"] > li');
          assert.equal(await rubric.count(), expected.rubric.criteria.length);
          for (const [index, criterion] of expected.rubric.criteria.entries()) {
            assert.equal(
              (await rubric.nth(index).locator("strong").innerText()).trim(),
              `${criterion.label} (${criterion.weight})`,
            );
          }
        }
      }
      reports[index]!.results.push({
        browser: browserType.name(),
        version: browser.version(),
        questionVariants: fixed.prompts.length,
        feedbackVariants: fixed.prompts.length,
      });
      await page.close();
    }
  } finally {
    await browser.close();
  }
}
// Re-read the projected data so measurement evidence contains only counts.
const outputBytes =
  (await readFile(views)).byteLength +
  (await readFile(explanations)).byteLength;
const counts = projections.map(
  ({ gradingChecks, expectedLocales, publicRecords }, index) => ({
    gradingChecks,
    results: reports[index]!.results,
    localeCount: expectedLocales,
    publicRecords,
  }),
);
const build = {
  buildMs,
  outputBytes,
  peakRssKiB: process.resourceUsage().maxRSS,
};
console.log(
  JSON.stringify(
    counts.length === 1
      ? { ...build, ...counts[0] }
      : { ...build, items: counts },
    null,
    2,
  ),
);
