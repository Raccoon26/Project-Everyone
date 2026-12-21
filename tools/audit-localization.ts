import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  lstat,
  realpath,
  mkdtemp,
  readFile,
  readdir,
  rm,
} from "node:fs/promises";
import { resolve, join, sep } from "node:path";
import { fingerprint } from "../packages/content-schema/src/canonical.ts";
import {
  identity,
  models,
  type ContentRecord,
  type Registry,
} from "../packages/content-schema/src/model.ts";
import {
  originalOf,
  translationIndex,
  translationReviewState,
} from "../packages/content-schema/src/translation.ts";
import {
  indexRecords,
  isWithdrawn,
  validateRegistry,
} from "../packages/content-schema/src/validation.ts";
import {
  publication,
  type PublicRecord,
} from "../packages/content-schema/src/publication.ts";
import { checkedDirectory } from "../packages/content-schema/src/snapshot.ts";
import { buildBank } from "../packages/assessment-engine/src/bank.ts";
import { gradingProjection } from "../packages/assessment-engine/src/grading/projection.ts";
import { compare } from "../packages/assessment-engine/src/grading/evaluators.ts";
import {
  openSearchBuild,
  publishSearch,
} from "../packages/content-schema/src/search/build.ts";
import {
  queryFrom,
  readCatalog,
  search,
  searchCache,
} from "../packages/content-schema/src/search/query.ts";
import type { SearchInput } from "../packages/content-schema/src/search/model.ts";

// Local audit only. No registration records, source texts, answers or identities
// are written to public assets or printed by this command.
const started = performance.now();
await checkedDirectory(".content-store/dev20-authoring");
const file = resolve(".content-store/dev20-authoring/editorial.sqlite");
const info = await lstat(file);
assert(
  info.isFile() &&
    info.nlink === 1 &&
    !info.isSymbolicLink() &&
    (await realpath(file)) === file,
);
const db = new DatabaseSync(file, { readOnly: true });
try {
  assert.deepEqual(Object.values(db.prepare("PRAGMA integrity_check").get()!), [
    "ok",
  ]);
  const controls = JSON.parse(
    String(db.prepare("SELECT body FROM controls WHERE slot=1").get()?.body),
  ) as Omit<Registry, "records">;
  const records = db
    .prepare("SELECT body FROM records ORDER BY id,revision")
    .all()
    .map(({ body }) => JSON.parse(String(body)) as ContentRecord);
  const timings = {};
  const registry = validateRegistry(
    { ...controls, records },
    "local editorial registry",
    timings,
  );
  const { exact, history } = indexRecords(registry.records);
  const latest = [...history.values()].map((series) => series.at(-1)!);
  const originals = latest.filter(
    (row) =>
      row.purpose === "learning" &&
      row.origin === "authored" &&
      models.translation.roles.original!.targets.includes(row.kind),
  );
  const translations = records.filter(
    (row) => row.kind === "translation" && row.origin === "authored",
  );
  const activeTranslations = latest.filter(
    (row) => row.kind === "translation" && row.origin === "authored",
  );
  const covered = new Set<string>();
  const languages: Record<
    string,
    {
      logical: number;
      revisions: number;
      currentOriginal: number;
      sourceChanged: number;
      reviewed: number;
      approved: number;
      published: number;
    }
  > = {};
  const kinds: Record<string, number> = {};
  const sourceKeys = new Set(
    registry.sources.map(({ target }) => identity(target)),
  );
  const rightsKeys = new Set(
    registry.rights.map(({ target }) => identity(target)),
  );
  for (const row of translations) {
    assert(sourceKeys.has(identity(row)) && rightsKeys.has(identity(row)));
    languages[row.locale] ??= {
      logical: 0,
      revisions: 0,
      currentOriginal: 0,
      sourceChanged: 0,
      reviewed: 0,
      approved: 0,
      published: 0,
    };
    languages[row.locale]!.revisions++;
  }
  for (const row of activeTranslations) {
    const target = originalOf(row)!;
    const original = exact.get(identity(target))!;
    const current = history.get(target.id)?.at(-1);
    const language = languages[row.locale]!;
    language.logical++;
    const state = translationReviewState(
      row,
      original,
      current,
      isWithdrawn(registry, row) || isWithdrawn(registry, target),
    );
    if (state === "SOURCE_REVIEW_REQUIRED") language.sourceChanged++;
    else if (state !== "WITHDRAWN") {
      language.currentOriginal++;
      covered.add(target.id);
    }
    kinds[original.kind] = (kinds[original.kind] ?? 0) + 1;
    const reviews = registry.reviews.filter(
      (review) =>
        identity(review.target) === identity(row) &&
        review.fingerprint === fingerprint(row) &&
        review.actor !== row.author &&
        review.outcome === "passed",
    );
    if (
      ["translation", "terminology"].every((type) =>
        reviews.some((review) => review.type === type),
      )
    )
      language.reviewed++;
    if (row.state === "APPROVED") language.approved++;
    if (row.state === "PUBLISHED") language.published++;
  }
  const indexStarted = performance.now();
  const index = translationIndex(translations);
  const indexMs = performance.now() - indexStarted;
  const lookupStarted = performance.now();
  let lookups = 0;
  for (const row of originals)
    for (const locale of registry.locales) {
      index.get(row, locale);
      lookups++;
    }
  const lookupMs = performance.now() - lookupStarted;
  const questions = latest.filter(
    (row) => row.kind === "question" && row.origin === "authored",
  );
  assert.equal(questions.length, 1000);
  const view: PublicRecord[] = records.map((row) => ({
    ...row,
    fingerprint: fingerprint(row),
    sources: [],
  }));
  const bankStarted = performance.now();
  const asOf = new Date().toISOString().slice(0, 10);
  const bank = buildBank(view, asOf);
  const bankMs = performance.now() - bankStarted;
  assert.equal(bank.fixed.length, 909);
  const gradingStarted = performance.now();
  const grading = gradingProjection(view, bank.fixed, asOf);
  const gradingMs = performance.now() - gradingStarted;
  let questionVariants = 0,
    feedbackVariants = 0,
    manualVariants = 0,
    checkCount = 0;
  for (const [position, item] of bank.fixed.entries()) {
    const result = grading[position]!;
    assert(result);
    feedbackVariants += result.feedbackVariants?.length ?? 0;
    for (const prompt of item.prompts.slice(1)) {
      questionVariants++;
      assert(prompt.translation && exact.has(identity(prompt.translation)));
      const { model, policies } = result.bundle;
      const rule = policies[0]!.policy.rule;
      const order = prompt.choices?.map(({ id }) => id).reverse() ?? [];
      if (rule.kind === "choice") {
        for (const id of order) {
          const evaluated = compare(
            prompt,
            { kind: "choice", ids: [id] },
            model,
            rule,
            1,
            order,
          );
          assert(
            "earned" in evaluated &&
              evaluated.earned === Number(model.choices?.includes(id)),
          );
          checkCount++;
        }
      } else if (rule.kind === "numeric") {
        const evaluated = compare(
          prompt,
          { kind: "text", value: model.response },
          model,
          rule,
          1,
          order,
        );
        assert("earned" in evaluated && evaluated.earned === 1);
        checkCount++;
      } else if (rule.kind === "manual") {
        const evaluated = compare(
          prompt,
          { kind: "text", value: "Self-review" },
          model,
          rule,
          1,
          order,
        );
        assert(
          "state" in evaluated && evaluated.state === "MANUAL_REVIEW_REQUIRED",
        );
        manualVariants++;
        checkCount++;
      }
      assert(
        result.feedbackVariants?.some(
          (variant) => variant.locale === prompt.locale,
        ),
      );
    }
  }
  // Measure the actual private practice corpus in a disposable test-channel index.
  // The public release below is independent and must contain no pending input.
  const parent = await checkedDirectory(".content-store/dev22");
  const scratch = await mkdtemp(join(parent, "index-measure-"));
  const searchRoot = join(scratch, "search-data");
  let searchMetrics;
  try {
    const searchStarted = performance.now();
    const builder = await openSearchBuild(
      searchRoot,
      "dev22-private-measure",
      "test",
    );
    const partitions = new Map<string, SearchInput[]>();
    for (const item of bank.fixed)
      for (const prompt of item.prompts) {
        const partition = prompt.locale + ".question";
        const group = partitions.get(partition) ?? [];
        group.push({
          id: prompt.key.id,
          revision: prompt.key.revision,
          kind: "question",
          status: "published",
          locale: prompt.locale,
          title: prompt.title,
          body: prompt.prompt,
          href:
            "/practice/?item=" +
            encodeURIComponent(prompt.key.id) +
            "&revision=" +
            prompt.key.revision,
          translation: prompt.translation,
          filters: {
            discipline: item.row.facets.disciplines,
            level: [String(item.row.facets.level)],
          },
        });
        partitions.set(partition, group);
      }
    for (const [name, group] of partitions) await builder.append(name, group);
    const built = await builder.finish();
    const constructionMs = performance.now() - searchStarted;
    const verifyStarted = performance.now();
    await publishSearch(searchRoot, built.pointer, "test");
    const verificationMs = performance.now() - verifyStarted;
    let readBytes = 0,
      reads = 0;
    const read = searchCache(
      async (path) => {
        const value = await readFile(join(scratch, path));
        reads++;
        readBytes += value.byteLength;
        return new Uint8Array(value);
      },
      2 * 1024 * 1024,
    );
    const manifest = await readCatalog(built.pointer, read, "test");
    const queryStarted = performance.now();
    const found = await search(
      [manifest],
      queryFrom(
        new URLSearchParams({
          sq: "道のり",
          "s-language": "ja",
          "s-kind": "question",
        }),
      ),
      read,
    );
    assert(found.results.some((row) => row.translation && row.locale === "ja"));
    const queryMs = performance.now() - queryStarted;
    const files = await readdir(searchRoot);
    searchMetrics = {
      indexedQuestionVariants: bank.fixed.length + questionVariants,
      partitions: partitions.size,
      constructionMs,
      verificationMs,
      queryMs,
      readBytes,
      reads,
      files: files.length,
      bytes: built.bytesWritten,
      matched: found.count,
    };
  } finally {
    const actual = await realpath(scratch);
    assert(actual.startsWith(parent + sep) && actual === scratch);
    await rm(actual, { recursive: true });
  }
  const release = publication(registry, {
    id: "dev22-audit",
    asOf,
    channel: "public",
  });
  assert.equal(release.records.length, 0);
  const curriculumCandidateMappings = latest.filter(
    (row) => row.kind === "curriculumMapping",
  ).length;
  const curriculumMappingRevisions = registry.records.filter(
    (row) => row.kind === "curriculumMapping",
  ).length;
  const bytes = Buffer.byteLength(JSON.stringify(activeTranslations));
  const translationSources = new Set(
    activeTranslations.map((row) => originalOf(row)!.id),
  );
  console.log(
    JSON.stringify(
      {
        databaseIntegrity: "ok",
        registryRecords: records.length,
        questions: questions.length,
        questionRevisions: records.filter((row) => row.kind === "question")
          .length,
        logicalTranslations: activeTranslations.length,
        translationRevisions: translations.length,
        originalMaterials: originals.length,
        originalMaterialsWithCandidate: translationSources.size,
        currentOriginalMaterialsWithCandidate: covered.size,
        untranslatedInEveryOtherLanguage: originals.length - covered.size,
        languages,
        kinds,
        curriculumCandidateMappings,
        curriculumMappingRevisions,
        privatePracticeQuestions: bank.fixed.length,
        excludedHighRisk: questions.length - bank.fixed.length,
        questionVariants,
        feedbackVariants,
        manualVariants,
        gradingChecks: checkCount,
        publicRecords: release.records.length,
        translationCandidateBytes: bytes,
        indexMs,
        lookupCount: lookups,
        lookupMs,
        bankMs,
        gradingMs,
        privateSearch: searchMetrics,
        validation: timings,
        peakRssKiB: process.resourceUsage().maxRSS,
        elapsedMs: performance.now() - started,
      },
      null,
      2,
    ),
  );
} finally {
  db.close();
}
