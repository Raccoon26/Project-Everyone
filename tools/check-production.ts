import assert from "node:assert/strict";
import { lstat } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";
import { buildBank } from "../packages/assessment-engine/src/bank.ts";
import {
  generate,
  prepareRule,
} from "../packages/assessment-engine/src/generate.ts";
import { gradingProjection } from "../packages/assessment-engine/src/grading/projection.ts";
import { compare } from "../packages/assessment-engine/src/grading/evaluators.ts";
import {
  canonical,
  fingerprint,
  sha256,
} from "../packages/content-schema/src/canonical.ts";
import { change } from "../packages/content-schema/src/editorial.ts";
import {
  identity,
  recordSchema,
  type ContentRecord,
  type Registry,
} from "../packages/content-schema/src/model.ts";
import { ContentError } from "../packages/content-schema/src/validation.ts";
import {
  publication,
  type PublicRecord,
} from "../packages/content-schema/src/publication.ts";
import {
  checkedDirectory,
  checkedFile,
} from "../packages/content-schema/src/snapshot.ts";
import { renderBlocks } from "../packages/learning-engine/src/blocks.ts";
import { projectLabs } from "../packages/learning-engine/src/lab-catalog.ts";
import { runLab } from "../packages/learning-engine/src/lab.ts";
import { readJson, readWorkspace } from "./content-input.ts";
import { compareProductionBatches } from "./production-comparison.ts";

type Row = {
  discipline: string;
  levels: number[];
  originalLocales: string[];
  records: number;
  concepts?: number;
  structuredVisuals?: number;
  counts: Record<string, number>;
};
type Entry = {
  id: string;
  asOf: string;
  sha256: string;
  rows: Row[];
  revisionOnly?: boolean;
  independentQuestionsAdded?: number;
  questionRevisions?: number;
  atRegistration?: {
    storedVariants: number;
    validated: number;
    awaitingReview: number;
    approved: number;
    published: number;
  };
};
const { values } = parseArgs({
  options: {
    batch: { type: "string" },
    id: { type: "string" },
    registered: { type: "boolean" },
    "compare-prior": { type: "boolean" },
  },
});
const { registry: baseline } = await readWorkspace();
const ledger = (await readJson("docs/content/production-ledger.json")) as {
  schemaVersion: number;
  batches: Entry[];
  activeTriLanguageProduction?: {
    activeUnit?: string;
    focus?: string;
    progress: string;
    languages: string[];
    targetDistinctQuestions: number;
  };
  planning?: {
    lastCompleted: string;
    exactRecords: number;
    states: Record<string, number>;
    coverage: { discipline: string; units: number; questions: number }[];
    next: { discipline: string; unit: string; reason: string }[];
  };
};
assert.equal(ledger.schemaVersion, 1);
if (ledger.activeTriLanguageProduction) {
  const active = ledger.activeTriLanguageProduction;
  if (active.focus) {
    assert.equal(active.focus, "docs/content/math-focus.json");
    const track = (await readJson(active.focus)) as {
      activeUnit: string;
      release: string;
      independentApproval: boolean;
      publication: boolean;
      privateUnits?: Record<string, string>;
      activeDraft?: {
        unit: string;
        newDrafts: number;
        distribution?: {
          difficulty: Record<string, number>;
          type: Record<string, number>;
        };
        draftReceipts?: string[];
      };
    };
    const plan = (
      (await readJson("docs/content/production-plan.json")) as {
        activeProduction: { unit: string };
      }
    ).activeProduction;
    assert.equal(track.activeUnit, active.activeUnit);
    assert.equal(track.activeUnit, plan.unit);
    assert.equal(track.release, "RELEASE_BLOCKED");
    assert.equal(track.publication, false);
    assert.equal(track.independentApproval, false);
    const draft = track.activeDraft;
    if (draft) assert.equal(draft.unit, track.activeUnit);
    for (const [ref, digest] of Object.entries(track.privateUnits ?? {})) {
      assert.match(ref, /^unit:foundation-[a-z0-9]+(?:-[a-z0-9]+)*@1$/u);
      assert.match(digest, /^[0-9a-f]{64}$/u);
    }
    if (track.activeUnit.startsWith("unit:foundation-")) {
      assert.ok(
        track.privateUnits?.[track.activeUnit],
        "Missing private lesson fingerprint",
      );
      if (draft?.distribution) {
        for (const facet of [
          draft.distribution.difficulty,
          draft.distribution.type,
        ]) {
          const rows = Object.values(facet);
          assert.ok(
            rows.every((value) => Number.isSafeInteger(value) && value >= 0),
          );
          assert.equal(
            rows.reduce((n, v) => n + v, 0),
            draft.newDrafts,
          );
        }
        assert.ok(
          draft.draftReceipts?.length &&
            new Set(draft.draftReceipts).size === draft.draftReceipts.length,
        );
        for (const id of draft.draftReceipts)
          assert.match(id, /^[a-f0-9]{64}$/u);
      }
    }
  }
  assert.equal(
    active.progress,
    "docs/content/tri-language-production-progress.json",
  );
  assert.deepEqual(active.languages, ["ko", "ja", "en"]);
  const progress = (await readJson(active.progress)) as {
    state: string;
    release: string;
    registeredExisting: number;
    registeredNew: number;
    stagedNew: number;
    cumulativeOriginalCandidates: number;
    remainingDistinctQuestions: number;
    target: { distinctQuestions: number; languageVersions: number };
    stagedExistingCompleted: number;
    stagedAllThreeInternal: number;
    combinedAllThreeInternal: number;
    baselineAllThreeStructural: number;
    combinedAllThreeStructural: number;
    language: {
      locale: string;
      combinedInternallyChecked: number;
      combinedStructurallyComplete: number;
      combinedWritten: number;
    }[];
    validation: {
      retainedBaseline: {
        question: string;
        retainedOriginals: number;
        sourceRecords: number;
        sourceSha256: string;
        adapterSha256: string;
        evidenceSha256: string;
        addedRecords: number;
        addedTranslations: number;
        publicRecords: number;
        localeViews: number;
        feedbackViews: number;
        gradingChecks: number;
        exactInputs: number;
        independentReview: boolean;
      };
    };
    independentReviews: number;
    approved: number;
    published: number;
    byDiscipline: Record<
      string,
      { registered: number; stagedNew: number; cumulative: number }
    >;
    byLevel: Record<
      string,
      { registered: number; stagedNew: number; cumulative: number }
    >;
    byType: Record<
      string,
      { registered: number; stagedNew: number; cumulative: number }
    >;
  };
  assert.equal(
    progress.target.distinctQuestions,
    active.targetDistinctQuestions,
  );
  assert.equal(
    progress.target.languageVersions,
    active.targetDistinctQuestions * active.languages.length,
  );
  assert.equal(
    progress.registeredExisting + progress.registeredNew + progress.stagedNew,
    progress.cumulativeOriginalCandidates,
  );
  assert.equal(
    progress.remainingDistinctQuestions + progress.cumulativeOriginalCandidates,
    active.targetDistinctQuestions,
  );
  assert.equal(
    progress.stagedAllThreeInternal,
    progress.stagedNew + progress.stagedExistingCompleted,
  );
  // Check the public accounting. Replaying the private receipt and checking
  // disjoint question IDs require the local editorial and draft databases.
  const retained = progress.validation.retainedBaseline;
  assert.match(retained.question, /^question:[a-z0-9-]+@[1-9]\d*$/);
  assert.equal(retained.retainedOriginals, 1);
  for (const n of [
    progress.combinedAllThreeStructural,
    progress.combinedAllThreeInternal,
    progress.baselineAllThreeStructural,
    progress.stagedExistingCompleted,
    progress.remainingDistinctQuestions,
    ...progress.language.flatMap((row) => [
      row.combinedInternallyChecked,
      row.combinedStructurallyComplete,
      row.combinedWritten,
    ]),
  ])
    assert.ok(Number.isSafeInteger(n) && n >= 0);
  assert.ok(retained.retainedOriginals <= progress.baselineAllThreeStructural);
  assert.equal(retained.sourceRecords, 4 + 3 * (active.languages.length - 1));
  for (const digest of [
    retained.sourceSha256,
    retained.evidenceSha256,
    retained.adapterSha256,
  ])
    assert.match(digest, /^[0-9a-f]{64}$/);
  assert.equal(retained.addedRecords, 0);
  assert.equal(retained.addedTranslations, 0);
  assert.equal(retained.publicRecords, 0);
  assert.equal(retained.independentReview, false);
  assert.equal(retained.localeViews, 3 * active.languages.length);
  assert.equal(retained.feedbackViews, retained.localeViews);
  for (const n of [retained.gradingChecks, retained.exactInputs]) {
    assert.ok(Number.isSafeInteger(n) && n > 0);
  }
  assert.equal(
    progress.combinedAllThreeInternal,
    progress.stagedAllThreeInternal + retained.retainedOriginals,
  );
  assert.ok(
    progress.combinedAllThreeInternal <= progress.combinedAllThreeStructural &&
      progress.combinedAllThreeStructural <=
        progress.cumulativeOriginalCandidates,
  );
  assert.deepEqual(
    progress.language.map((row) => row.locale).sort(),
    [...active.languages].sort(),
  );
  for (const row of progress.language) {
    assert.ok(
      row.combinedInternallyChecked >= progress.combinedAllThreeInternal &&
        row.combinedInternallyChecked <= row.combinedStructurallyComplete &&
        row.combinedStructurallyComplete <= row.combinedWritten &&
        row.combinedWritten <= progress.cumulativeOriginalCandidates,
    );
  }
  assert.equal(progress.release, "RELEASE_BLOCKED");
  assert.equal(
    progress.state,
    progress.remainingDistinctQuestions === 0 &&
      progress.combinedAllThreeInternal === progress.target.distinctQuestions
      ? "TARGET_COMPLETE"
      : "IN_PROGRESS",
  );
  assert.ok(
    [progress.independentReviews, progress.approved, progress.published].every(
      (value) => Number.isSafeInteger(value) && value >= 0,
    ),
  );
  assert.ok(
    progress.published <= progress.approved &&
      progress.approved <= progress.independentReviews,
  );
  for (const facet of [
    progress.byDiscipline,
    progress.byLevel,
    progress.byType,
  ]) {
    let originals = 0,
      staged = 0;
    for (const row of Object.values(facet)) {
      assert.equal(row.registered + row.stagedNew, row.cumulative);
      assert.ok(
        [row.registered, row.stagedNew].every(
          (value) => Number.isSafeInteger(value) && value >= 0,
        ),
      );
      originals += row.registered;
      staged += row.stagedNew;
    }
    assert.equal(
      originals,
      progress.registeredExisting + progress.registeredNew,
    );
    assert.equal(staged, progress.stagedNew);
  }
}
assert.ok(Array.isArray(ledger.batches));
assert.equal(
  new Set(ledger.batches.map(({ id }) => id)).size,
  ledger.batches.length,
);
for (const item of ledger.batches) {
  assert.match(item.id, /^dev21-batch-[0-9]{2,}$/u);
  assert.match(item.sha256, /^[a-f0-9]{64}$/u);
  assert.equal(
    new Date(item.asOf + "T00:00:00Z").toISOString().slice(0, 10),
    item.asOf,
  );
  assert.ok(item.rows.length);
  assert.equal(
    new Set(item.rows.map(({ discipline }) => discipline)).size,
    item.rows.length,
  );
  for (const row of item.rows) {
    assert.ok(
      baseline.records.some(
        (record) =>
          record.id === row.discipline && record.kind === "discipline",
      ),
    );
    assert.ok(
      row.originalLocales.length &&
        row.originalLocales.every((locale) =>
          baseline.locales.includes(locale),
        ),
    );
    assert.ok(
      row.levels.every(
        (level) => Number.isInteger(level) && level >= 0 && level <= 9,
      ),
    );
    assert.ok(
      Object.values(row.counts).every(
        (count) => Number.isSafeInteger(count) && count >= 0,
      ),
    );
    if (row.structuredVisuals !== undefined)
      assert.ok(
        Number.isSafeInteger(row.structuredVisuals) &&
          row.structuredVisuals >= 0,
      );
    if (row.concepts !== undefined)
      assert.ok(Number.isSafeInteger(row.concepts) && row.concepts >= 0);
    const counted =
      Object.values(row.counts).reduce((total, count) => total + count, 0) +
      (row.structuredVisuals ?? 0) +
      (row.concepts ?? 0);
    assert.ok(Number.isSafeInteger(row.records) && row.records >= counted);
  }
  if (item.atRegistration) {
    const total = item.rows.reduce((sum, row) => sum + row.records, 0);
    const { storedVariants, validated, awaitingReview, approved, published } =
      item.atRegistration;
    assert.ok(
      [storedVariants, validated, awaitingReview, approved, published].every(
        (count) => Number.isSafeInteger(count) && count >= 0 && count <= total,
      ),
    );
    assert.ok(awaitingReview + approved <= validated && published <= approved);
  }
  if (item.revisionOnly) {
    assert.equal(item.independentQuestionsAdded, 0);
    assert.equal(
      item.questionRevisions,
      item.rows.reduce((sum, row) => sum + row.counts.question!, 0),
    );
  }
}
if (values.batch) {
  const entry = ledger.batches.find(({ id }) => id === values.id);
  assert.ok(entry, "Specify the production ledger ID with --id");
  await verifyBatch(
    entry,
    values.batch,
    values.registered ?? false,
    values["compare-prior"] ?? false,
  );
} else {
  assert.ok(
    !values.id && !values.registered && !values["compare-prior"],
    "Provide --batch for private verification",
  );
  if (ledger.planning) {
    const { lastCompleted, exactRecords, states, coverage, next } =
      ledger.planning;
    assert.equal(lastCompleted, ledger.batches.at(-1)?.id);
    assert.equal(
      exactRecords,
      ledger.batches.reduce(
        (n, batch) =>
          n + batch.rows.reduce((count, row) => count + row.records, 0),
        0,
      ),
    );
    assert.equal(
      exactRecords,
      Object.values(states).reduce((n, count) => n + count, 0),
    );
    const disciplines = baseline.records
      .filter((row) => row.kind === "discipline")
      .map((row) => row.id);
    assert.deepEqual(
      coverage.map((row) => row.discipline).sort(),
      disciplines.sort(),
    );
    const plan = (await readJson("docs/content/production-plan.json")) as {
      schemaVersion: number;
      fields: {
        discipline: string;
        foundation: string;
        next: { unit: string }[];
      }[];
    };
    assert.equal(plan.schemaVersion, 1);
    assert.equal(
      new Set(plan.fields.map((field) => field.discipline)).size,
      plan.fields.length,
    );
    assert.equal(
      new Set(next.map((item) => item.discipline)).size,
      next.length,
    );
    for (const item of next) {
      const field = plan.fields.find(
        (field) => field.discipline === item.discipline,
      );
      assert.ok(
        field &&
          [
            field.foundation,
            ...field.next.map((candidate) => candidate.unit),
          ].includes(item.unit),
      );
      assert.ok(item.reason.trim().length);
    }
  }
  console.log(
    `Production ledger: ${ledger.batches.length} batch entries; private source excluded from public catalog`,
  );
}

async function readProductionBatch(entry: Entry, path: string, folder: string) {
  const file = resolve(path);
  const inside = relative(folder, file);
  assert.ok(
    inside && !isAbsolute(inside) && !/^\.\.(?:[/\\]|$)/u.test(inside),
    "Batch must be in the private work directory",
  );
  assert.ok((await lstat(file)).size <= 4 * 1024 * 1024);
  const bytes = await checkedFile(file);
  assert.equal(sha256(bytes), entry.sha256);
  const data = JSON.parse(bytes.toString("utf8")) as object;
  const batch = change.parse({
    ...data,
    action: "batch",
    reason: "Production verification",
    dryRun: true,
  });
  assert.equal(batch.action, "batch");
  assert.deepEqual(Object.keys(data).sort(), [
    "licenses",
    "records",
    "rights",
    "sources",
  ]);
  return { batch, bytes };
}

async function verifyBatch(
  entry: Entry,
  path: string,
  registered: boolean,
  comparePrior: boolean,
) {
  const started = performance.now();
  const folder = await checkedDirectory(".content-store");
  const { batch, bytes } = await readProductionBatch(entry, path, folder);
  const own = batch.records.map((row) => recordSchema.parse(row));
  const ownKeys = new Set(own.map(identity));
  assert.equal(ownKeys.size, own.length);
  const knownKeys = new Set([...baseline.records, ...own].map(identity));
  const needsPrior = own.some((row) =>
    [
      ...row.links.map((item) => item.target),
      ...(row.previous ? [row.previous] : []),
    ].some((key) => !knownKeys.has(identity(key))),
  );
  async function* priorBatches() {
    if (!comparePrior && !needsPrior) return;
    for (const prior of ledger.batches.slice(
      0,
      ledger.batches.indexOf(entry),
    )) {
      const { batch: previous } = await readProductionBatch(
        prior,
        resolve(
          folder,
          "dev21",
          prior.id.slice("dev21-".length),
          "registration.json",
        ),
        folder,
      );
      yield { id: prior.id, batch: previous };
    }
  }
  const comparison = await compareProductionBatches(
    folder,
    baseline,
    { id: entry.id, batch },
    priorBatches(),
  );
  const { registry } = comparison;
  const records = registry.records.filter((row) => ownKeys.has(identity(row)));
  assert.equal(records.length, own.length);
  if (entry.revisionOnly) {
    assert.ok(records.every((row) => row.revision > 1));
    assert.equal(
      entry.questionRevisions,
      records.filter((row) => row.kind === "question").length,
    );
  }
  const toKey = ({ id, revision }: ContentRecord) => ({ id, revision });
  for (const record of records) {
    assert.equal(record.origin, "authored");
    assert.equal(record.state, "DRAFT");
    assert.ok(
      batch.sources.some((s) => identity(s.target) === identity(record)),
    );
    assert.ok(
      batch.rights.some((r) => identity(r.target) === identity(record)),
    );
  }
  assert.ok(batch.licenses.every((x) => x.status === "pending"));
  assert.ok(batch.rights.every((x) => !x.verified));
  assert.throws(
    () =>
      publication(registry, {
        id: "draft-release-guard",
        channel: "public",
        asOf: entry.asOf,
        members: records.map(toKey),
      }),
    (error: unknown) =>
      error instanceof ContentError &&
      error.issues.length === records.length &&
      error.issues.every((issue) => issue.code === "NOT_PUBLISHABLE"),
  );
  const batchKeys = new Set(records.map(identity));
  assert.ok(
    publication(registry, {
      id: "automatic-release-guard",
      channel: "public",
      asOf: entry.asOf,
    }).records.every((record) => !batchKeys.has(identity(record))),
  );
  assert.equal(
    comparison.exactDuplicates,
    0,
    "Exact duplicate question candidates need triage before this batch is accepted",
  );
  const counted = [
    "course",
    "unit",
    "explanation",
    "question",
    "example",
    "questionGenerator",
    "translation",
    "experiment",
  ];
  for (const field of entry.rows) {
    const owned = records.filter(
      (record) => record.disciplines[0] === field.discipline,
    );
    assert.equal(owned.length, field.records);
    if (field.concepts !== undefined)
      assert.equal(
        owned.filter((row) => row.kind === "concept").length,
        field.concepts,
      );
    if (field.structuredVisuals !== undefined)
      assert.equal(
        owned.filter(
          (row) =>
            (row.kind === "chart" && row.data.plot) ||
            (["diagram", "map"].includes(row.kind) && row.data.drawing),
        ).length,
        field.structuredVisuals,
      );
    assert.deepEqual(
      field.counts,
      Object.fromEntries(
        counted.map((kind) => [
          kind,
          owned.filter((x) => x.kind === kind).length,
        ]),
      ),
    );
    const units = owned.filter((x) => x.kind === "unit");
    assert.deepEqual(
      [...new Set(units.map((x) => x.data.level))].sort(),
      field.levels,
    );
    assert.deepEqual(
      [...new Set(units.map((x) => x.locale))].sort(),
      field.originalLocales,
    );
  }
  assert.ok(
    records.every((row) =>
      entry.rows.some((field) => field.discipline === row.disciplines[0]),
    ),
  );
  const reviewQueue = registered
    ? await verifyStored(folder, records, batch)
    : null;
  if (entry.atRegistration)
    assert.equal(records.length, entry.atRegistration.validated);

  // Exercise consumer data shapes using the exact dependency closure. A later
  // question revision can retain its earlier answer, grading policy and figure.
  // These records stay private and receive no release signatures or approvals.
  const view: PublicRecord[] = registry.records.map((row) => ({
    ...row,
    fingerprint: fingerprint(row),
    sources: [],
  }));
  const projectedBank = buildBank(view, entry.asOf);
  const bank = {
    fixed: projectedBank.fixed.filter((item) =>
      batchKeys.has(identity(item.row.key)),
    ),
    rules: projectedBank.rules.filter((item) =>
      batchKeys.has(identity(item.key)),
    ),
  };
  const questions = records.filter((x) => x.kind === "question");
  const questionCount = questions.length;
  const awaitingValidity = questions.filter(
    (row) =>
      row.disciplines.some((id) =>
        [
          "discipline:16",
          "discipline:17",
          "discipline:finance",
          "discipline:tax",
        ].includes(id),
      ) && !(row.data.practice as { validity?: unknown } | undefined)?.validity,
  );
  for (const row of awaitingValidity) {
    assert.equal(row.risk, "high");
    assert.ok(
      !bank.fixed.some((item) => identity(item.row.key) === identity(row)),
    );
  }
  // Drafts requiring actual high-risk validity review must remain excluded
  // from the practice projection. Ordinary practice rows must still project.
  assert.equal(bank.fixed.length, questionCount - awaitingValidity.length);
  const exactView = new Map(view.map((row) => [identity(row), row]));
  for (const item of bank.fixed) {
    const question = exactView.get(identity(item.row.key))!;
    for (const { target } of question.links.filter(
      ({ role }) => role === "media",
    )) {
      const media = exactView.get(identity(target));
      assert.ok(media, "Missing exact question media");
      if (media.kind !== "mediaReference") {
        assert.ok(
          item.media.some((record) => identity(record) === identity(target)),
        );
      }
    }
  }
  const grading = gradingProjection(view, bank.fixed, entry.asOf);
  let manual = 0;
  for (const [index, item] of grading.entries()) {
    assert.ok(item, "Every instructional question needs feedback");
    const prompt = bank.fixed[index]!.prompts[0]!;
    const { model, policies } = item.bundle;
    assert.equal(item.feedback.content.answer, model.response);
    const rule = policies[0]!.policy.rule;
    const order = prompt.choices?.map((x) => x.id) ?? [];
    if (rule.kind === "manual") {
      assert.ok(item.feedback.rubric?.criteria.length);
      const result = compare(
        prompt,
        { kind: "text", value: "Study response" },
        model,
        rule,
        1,
        order,
      );
      assert.ok("state" in result && result.state === "MANUAL_REVIEW_REQUIRED");
      manual++;
    }
    if (rule.kind === "choice") {
      for (const choice of order) {
        const result = compare(
          prompt,
          { kind: "choice", ids: [choice] },
          model,
          rule,
          1,
          order,
        );
        assert.ok(
          "earned" in result &&
            result.earned === Number(model.choices?.includes(choice)),
        );
      }
    }
    if (rule.kind === "multiple" && rule.method === "exact") {
      const expected = model.choices!;
      const correct = compare(
        prompt,
        { kind: "choice", ids: expected.toReversed() },
        model,
        rule,
        1,
        order,
      );
      assert.ok("earned" in correct && correct.earned === 1);
      const missing = compare(
        prompt,
        { kind: "choice", ids: expected.slice(1) },
        model,
        rule,
        1,
        order,
      );
      assert.ok("earned" in missing && missing.earned === 0);
      const extra = order.find((id) => !expected.includes(id));
      if (extra) {
        const wrong = compare(
          prompt,
          { kind: "choice", ids: [...expected, extra] },
          model,
          rule,
          1,
          order,
        );
        assert.ok("earned" in wrong && wrong.earned === 0);
      }
    }
    if (rule.kind === "cells" && prompt.type === "order") {
      const values = Object.fromEntries(
        order.map((id, position) => [
          id,
          model.cells![rule.slots[position]!.id]![0]!,
        ]),
      );
      const correct = compare(
        prompt,
        { kind: "cells", values },
        model,
        rule,
        1,
        order,
      );
      assert.ok("earned" in correct && correct.earned === 1);
      const first = order[0]!;
      const second = order[1]!;
      const invalid = compare(
        prompt,
        { kind: "cells", values: { ...values, [first]: values[second]! } },
        model,
        rule,
        1,
        order,
      );
      assert.ok("state" in invalid && invalid.state === "INVALID_RESPONSE");
    }
    if (rule.kind === "numeric") {
      const result = compare(
        prompt,
        { kind: "text", value: model.response },
        model,
        rule,
        1,
        order,
      );
      assert.ok("earned" in result && result.earned === 1);
    }
  }
  let generatorChecks = 0;
  for (const rule of bank.rules) {
    const prepared = await prepareRule(rule);
    for (let seed = 0; seed < 128; seed++) {
      const item = await generate(rule, seed, prepared);
      assert.ok(item.verification.answer && item.verification.reasoning);
      generatorChecks++;
    }
  }
  const labs = projectLabs(view).filter(({ row }) =>
    batchKeys.has(identity(row)),
  );
  assert.equal(
    labs.length,
    records.filter((row) => row.kind === "experiment").length,
  );
  for (const lab of labs) {
    const result = await runLab(lab.config, lab.defaults, 1238233, {
      signal: new AbortController().signal,
    });
    assert.deepEqual(result.rows, lab.baseline);
  }
  for (const row of records.filter((r) =>
    ["explanation", "example", "answerExplanation", "translation"].includes(
      r.kind,
    ),
  )) {
    assert.ok(
      renderBlocks(String(row.data.body), row.data.format, "private-check")
        .blocks.length,
    );
  }
  console.log(
    JSON.stringify({
      id: entry.id,
      records: records.length,
      bytes: bytes.length,
      questionCount,
      questionRevisions: questions.filter((row) => row.revision > 1).length,
      awaitingValidity: awaitingValidity.length,
      manual,
      generatorChecks,
      labs: labs.length,
      exactDuplicates: comparison.exactDuplicates,
      numericPatternCandidates: comparison.numericPatternCandidates,
      peakClosureRecords: comparison.peakClosureRecords,
      ...(comparePrior
        ? {
            comparedQuestions: comparison.comparedQuestions,
            comparedLogicalQuestions: comparison.comparedLogicalQuestions,
          }
        : {}),
      published: 0,
      reviewQueue,
      milliseconds: Math.round(performance.now() - started),
    }),
  );
}

async function verifyStored(
  parent: string,
  records: ContentRecord[],
  batch: Pick<Registry, "sources" | "rights" | "licenses">,
) {
  const directory = await checkedDirectory(resolve(parent, "dev20-authoring"));
  const file = resolve(directory, "editorial.sqlite");
  const info = await lstat(file);
  assert.ok(info.isFile() && !info.isSymbolicLink() && info.nlink === 1);
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    let queued = 0;
    const get = db.prepare(
      "SELECT body FROM records WHERE id=? AND revision=?",
    );
    for (const row of records) {
      const saved = get.get(row.id, row.revision);
      assert.ok(
        saved,
        "Registered private revision is missing: " + identity(row),
      );
      const current = JSON.parse(String(saved.body)) as ContentRecord;
      assert.ok(["DRAFT", "IN_REVIEW"].includes(current.state));
      assert.equal(canonical({ ...current, state: row.state }), canonical(row));
      if (current.state === "IN_REVIEW") queued++;
    }
    assert.ok(
      db.prepare("SELECT slot FROM controls WHERE slot=1").get(),
      "The private editorial store has no provenance table",
    );
    for (const field of ["sources", "rights", "licenses"] as const) {
      const expected = new Map(
        batch[field].map((item) => [item.id, canonical(item)]),
      );
      const rows = db.prepare(
        `SELECT value FROM controls, json_each(controls.body, '$.${field}') WHERE slot=1`,
      );
      for (const saved of rows.iterate()) {
        const item = JSON.parse(String(saved.value)) as { id: string };
        const value = expected.get(item.id);
        if (value === undefined) continue;
        assert.equal(
          canonical(item),
          value,
          "Registered private provenance differs: " + item.id,
        );
        expected.delete(item.id);
      }
      assert.equal(
        expected.size,
        0,
        "Missing registered private provenance: " + field,
      );
    }
    return queued;
  } finally {
    db.close();
  }
}
