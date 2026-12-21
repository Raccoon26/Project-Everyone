import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdir, writeFile, realpath, lstat, readdir } from "node:fs/promises";
import { resolve, join, basename } from "node:path";
import { parseArgs } from "node:util";
import {
  fingerprint,
  canonical,
  sha256,
} from "../packages/content-schema/src/canonical.ts";
import {
  identity,
  type ContentRecord,
  type Registry,
} from "../packages/content-schema/src/model.ts";
import {
  validateRegistry,
  indexRecords,
} from "../packages/content-schema/src/validation.ts";
import {
  checkedDirectory,
  checkedFile,
} from "../packages/content-schema/src/snapshot.ts";
import { buildBank } from "../packages/assessment-engine/src/bank.ts";
import { gradingProjection } from "../packages/assessment-engine/src/grading/projection.ts";
import { compare } from "../packages/assessment-engine/src/grading/evaluators.ts";
import {
  prepareRule,
  generate,
} from "../packages/assessment-engine/src/generate.ts";
import { projectLabs } from "../packages/learning-engine/src/lab-catalog.ts";
import { runLab } from "../packages/learning-engine/src/lab.ts";
import type { PublicRecord } from "../packages/content-schema/src/publication.ts";
import { publication } from "../packages/content-schema/src/publication.ts";

// The actual manuscript, answer and review evidence stay under the ignored
// content store. Only aggregate results are intended for the public repository.
const root = resolve(".content-store/dev30");
await checkedDirectory(".content-store/dev20-authoring");
await mkdir(root, { recursive: true });
await checkedDirectory(root);
const dbFile = resolve(".content-store/dev20-authoring/editorial.sqlite");
const info = await lstat(dbFile);
assert(
  info.isFile() &&
    !info.isSymbolicLink() &&
    info.nlink === 1 &&
    (await realpath(dbFile)) === dbFile,
);
const db = new DatabaseSync(dbFile, { readOnly: true });
let registry: Registry;
try {
  assert.equal(
    db.prepare("PRAGMA integrity_check").get()?.integrity_check,
    "ok",
  );
  registry = validateRegistry(
    {
      ...JSON.parse(
        String(
          db.prepare("SELECT body FROM controls WHERE slot=1").get()?.body,
        ),
      ),
      records: db
        .prepare("SELECT body FROM records ORDER BY id,revision")
        .all()
        .map(({ body }) => JSON.parse(String(body))),
    },
    "private editorial registry",
  );
} finally {
  db.close();
}
const { exact, history } = indexRecords(registry.records);
const latest = [...history.values()]
  .map((series) => series.at(-1)!)
  .filter((row) => row.origin === "authored" && row.purpose === "learning");
const fields = Array.from(
  { length: 22 },
  (_, i) => `discipline:${String(i + 1).padStart(2, "0")}`,
);
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    field: { type: "string" },
    input: { type: "string" },
    kind: { type: "string" },
    start: { type: "string" },
    end: { type: "string" },
  },
});
const command = positionals[0];
const field = values.field ? `discipline:${values.field}` : undefined;
if (field) assert(fields.includes(field), "Unknown field");
const selected = latest.filter(
  (row) => !field || row.disciplines.includes(field),
);
const order = (a: ContentRecord, b: ContentRecord) =>
  a.id.localeCompare(b.id, "en");
const questions = (rows: ContentRecord[]) =>
  rows
    .filter((row) => row.kind === "question")
    .sort((a, b) => unit(a).localeCompare(unit(b), "en") || order(a, b));
function unit(row: ContentRecord) {
  return row.links.find((link) => link.role === "unit")?.target.id ?? "";
}
function linked(row: ContentRecord, role: string) {
  const link = row.links.find((item) => item.role === role);
  return link && exact.get(identity(link.target));
}
function independentKeyMatches(
  question: ContentRecord,
  answer: ContentRecord,
  independent: string,
) {
  const choices = answer.data.choices as string[] | undefined;
  if (choices && /^(?:[a-z]|,|\s)+$/u.test(independent)) {
    const proposed =
      independent.includes(",") || /\s/u.test(independent)
        ? independent.split(/[,\s]+/u).filter(Boolean)
        : [...independent];
    return question.data.type === "multiple"
      ? [...proposed].sort().join(",") === [...choices].sort().join(",")
      : proposed.join(",") === choices.join(",");
  }
  const accepted = answer.data.accepted as string[] | undefined;
  if (accepted) return accepted.includes(independent);
  return undefined;
}
function rowsBetween<T>(rows: T[]) {
  if (rows.length === 0 && !values.start && !values.end) return [];
  const start = Number(values.start ?? 1),
    end = Number(values.end ?? rows.length);
  assert(
    Number.isSafeInteger(start) &&
      start >= 1 &&
      Number.isSafeInteger(end) &&
      end >= start,
  );
  return rows.map((row, i) => ({ number: i + 1, row })).slice(start - 1, end);
}
async function writePrivate(name: string, data: unknown) {
  assert.equal(name, basename(name));
  await writeFile(join(root, name), JSON.stringify(data, null, 2) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
}
async function readInput() {
  assert(
    values.input && basename(values.input) === values.input,
    "Use a file in the private review store",
  );
  return JSON.parse(
    (await checkedFile(join(root, values.input))).toString("utf8"),
  );
}
const keyOf = (row: ContentRecord) => ({
  id: row.id,
  revision: row.revision,
  fingerprint: fingerprint(row),
});
type EditionKey = ReturnType<typeof keyOf>;
type QuestionReview = EditionKey & {
  answer: string;
  reasoning: string;
  registeredAnswer: EditionKey;
  registeredFeedback: EditionKey;
  registeredGrading: EditionKey;
  level: number;
  outcome: string;
  field: string;
};
function confirmEdition(key: EditionKey) {
  const record = exact.get(identity(key));
  assert(
    record && fingerprint(record) === key.fingerprint,
    "Historical evidence changed",
  );
  return record;
}
async function questionReviews() {
  const results: QuestionReview[] = [];
  for (const file of (await readdir(root))
    .filter((n) => /^review-\d{2}\.json$/u.test(n))
    .sort()) {
    const rows = JSON.parse(
      (await checkedFile(join(root, file))).toString("utf8"),
    ) as QuestionReview[];
    for (const row of rows) {
      const question = confirmEdition(row);
      for (const [role, key] of [
        ["answer", row.registeredAnswer],
        ["solution", row.registeredFeedback],
        ["grading", row.registeredGrading],
      ] as const) {
        assert.equal(
          linked(question, role),
          confirmEdition(key),
          "Historical question link changed",
        );
      }
    }
    results.push(...rows);
  }
  assert.equal(
    new Set(results.map((x) => x.id)).size,
    results.length,
    "Duplicate reviewed question ID",
  );
  return results;
}
const numbered = questions(selected);
const fieldSuffix = values.field ?? "";

if (command === "inventory") {
  const allQuestions = questions(latest);
  const counts = Object.fromEntries(
    [...new Set(latest.map((x) => x.kind))]
      .sort()
      .map((kind) => [kind, latest.filter((x) => x.kind === kind).length]),
  );
  const inventory = {
    schemaVersion: 1,
    registryExact: registry.records.length,
    registryFingerprint: sha256(canonical(registry)),
    learningExact: registry.records.filter(
      (row) => row.origin === "authored" && row.purpose === "learning",
    ).length,
    counts,
    byField: fields.map((discipline) => ({
      discipline,
      questions: allQuestions.filter((q) => q.disciplines.includes(discipline))
        .length,
    })),
    questionRevisions: registry.records.filter(
      (row) =>
        row.kind === "question" &&
        row.origin === "authored" &&
        row.purpose === "learning",
    ).length,
    translationRevisions: registry.records.filter(
      (row) =>
        row.kind === "translation" &&
        row.origin === "authored" &&
        row.purpose === "learning",
    ).length,
    highRisk: allQuestions.filter((x) => x.risk === "high").length,
    sourceCount: registry.sources.length,
    rightsCount: registry.rights.length,
    verifiedRights: registry.rights.filter((x) => x.verified).length,
    approvals: registry.approvals.length,
    reviewRecords: registry.reviews.length,
    approved: latest.filter((x) => x.state === "APPROVED").length,
    published: latest.filter((x) => x.state === "PUBLISHED").length,
  };
  assert.equal(allQuestions.length, 1000);
  await writePrivate("inventory.json", {
    ...inventory,
    queue: fields.map((discipline) => ({
      discipline,
      questions: questions(
        latest.filter((row) => row.disciplines.includes(discipline)),
      ).map(keyOf),
    })),
    records: latest.map(keyOf),
  });
  console.log(JSON.stringify(inventory, null, 2));
} else if (command === "questions" || command === "answers") {
  assert(field, "Choose a field");
  for (const { number, row: q } of rowsBetween(numbered)) {
    const data = q.data,
      options =
        (data.practice as {
          choices?: { id: string; text: string }[];
          level?: number;
        }) ?? {};
    if (command === "questions") {
      console.log(
        `${number} ${q.id.slice(9)}@${q.revision} L${options.level} ${data.type} | ${data.prompt}`,
      );
      if (options.choices)
        console.log(
          options.choices.map((x) => `${x.id})${x.text}`).join(" | "),
        );
      for (const link of q.links.filter((x) => x.role === "media")) {
        const media = exact.get(identity(link.target));
        assert(media);
        console.log(
          "  media",
          JSON.stringify({
            id: media.id,
            alt: media.data.alt,
            caption: media.data.caption,
            plot: media.data.plot,
            drawing: media.data.drawing,
          }),
        );
      }
    } else {
      const a = linked(q, "answer"),
        s = linked(q, "solution"),
        g = linked(q, "grading"),
        rubric = linked(q, "rubric");
      assert(a && s && g);
      console.log(
        `${number} ${q.id.slice(9)} | ${JSON.stringify(a.data)} | ${JSON.stringify(s.data.feedback)} | ${JSON.stringify(g.data.policy)}${rubric ? " | rubric " + JSON.stringify(rubric.data) : ""}`,
      );
    }
  }
} else if (command === "solutions") {
  assert(field && fieldSuffix);
  const input = await readInput();
  assert(
    Array.isArray(input) && input.length === numbered.length,
    "Provide one independent solution per question in the field",
  );
  const evidence = input.map((entry: unknown, index: number) => {
    assert(
      Array.isArray(entry) &&
        entry.length === 2 &&
        typeof entry[0] === "string" &&
        entry[0].trim() &&
        typeof entry[1] === "string" &&
        entry[1].trim(),
      "Expected [independent answer, reasoning]",
    );
    return {
      ...keyOf(numbered[index]!),
      answer: entry[0],
      reasoning: entry[1],
    };
  });
  await writePrivate(`solutions-${fieldSuffix}.json`, evidence);
  console.log(JSON.stringify({ field, independentSolutions: evidence.length }));
} else if (command === "record") {
  assert(field && fieldSuffix);
  const solutions = JSON.parse(
    (await checkedFile(join(root, `solutions-${fieldSuffix}.json`))).toString(
      "utf8",
    ),
  ) as {
    id: string;
    revision: number;
    fingerprint: string;
    answer: string;
    reasoning: string;
  }[];
  const input = await readInput();
  assert(
    Array.isArray(input) && input.length === numbered.length,
    "Provide one explicit comparison per question",
  );
  const evidence = input.map((entry: unknown, index: number) => {
    assert(
      Array.isArray(entry) &&
        entry.length === 2 &&
        ["matched", "correction", "uncertain"].includes(entry[0]) &&
        typeof entry[1] === "string" &&
        entry[1].trim(),
      "Expected a review outcome and observation",
    );
    const q = numbered[index]!,
      s = solutions[index]!;
    assert.deepEqual(
      keyOf(q),
      { id: s.id, revision: s.revision, fingerprint: s.fingerprint },
      "Reviewed revision changed",
    );
    const answer = linked(q, "answer"),
      feedback = linked(q, "solution"),
      grading = linked(q, "grading");
    assert(answer && feedback && grading);
    const keyMatch = independentKeyMatches(q, answer, s.answer);
    assert(
      keyMatch !== false || entry[0] !== "matched",
      "A different independent key requires an explicit correction or uncertainty",
    );
    return {
      ...s,
      registeredAnswer: keyOf(answer),
      registeredFeedback: keyOf(feedback),
      registeredGrading: keyOf(grading),
      outcome: entry[0],
      comparison: entry[1],
      keyMatch,
      risk: q.risk,
      level: (q.data.practice as { level: number }).level,
      unit: unit(q),
      field,
    };
  });
  await writePrivate(`review-${fieldSuffix}.json`, evidence);
  console.log(
    JSON.stringify({
      field,
      count: evidence.length,
      matched: evidence.filter((x) => x.outcome === "matched").length,
      correction: evidence.filter((x) => x.outcome === "correction").length,
      uncertain: evidence.filter((x) => x.outcome === "uncertain").length,
    }),
  );
} else if (command === "material-record") {
  assert(field && values.input);
  const input = await readInput();
  assert(Array.isArray(input));
  const entries = input.map((entry: unknown) => {
    assert(
      Array.isArray(entry) &&
        entry.length === 3 &&
        typeof entry[0] === "string" &&
        [
          "content-compared",
          "source-check-pending",
          "visual-render-pending",
        ].includes(entry[1]) &&
        typeof entry[2] === "string" &&
        entry[2].trim(),
    );
    const row = selected.find((item) => item.id === entry[0]);
    assert(
      row && row.kind !== "question",
      "Use a current non-question material ID",
    );
    return {
      ...keyOf(row),
      kind: row.kind,
      field,
      scope: entry[1],
      observation: entry[2],
    };
  });
  assert.equal(new Set(entries.map((entry) => entry.id)).size, entries.length);
  await writePrivate(
    `materials-${fieldSuffix}-${registry.records.length}-${sha256(canonical(entries)).slice(0, 12)}.json`,
    entries,
  );
  console.log(JSON.stringify({ field, reviewed: entries.length }));
} else if (command === "material-summary") {
  const entries = new Map<string, EditionKey>();
  for (const file of (await readdir(root)).filter((name) =>
    /^materials-\d{2}-\d+(?:-[a-f0-9]{12})?\.json$/u.test(name),
  )) {
    const records = JSON.parse(
      (await checkedFile(join(root, file))).toString("utf8"),
    ) as (EditionKey & { scope: string })[];
    for (const key of records) {
      const reviewed = confirmEdition(key);
      if (
        latest.some((row) => row.id === key.id && row.revision === key.revision)
      ) {
        entries.set(key.id, key);
        if (
          reviewed.kind === "translation" &&
          key.scope === "content-compared"
        ) {
          const original = linked(reviewed, "original");
          if (
            original &&
            latest.some((row) => identity(row) === identity(original))
          )
            entries.set(original.id, keyOf(original));
        }
      }
    }
  }
  const kinds = [
    "course",
    "unit",
    "concept",
    "explanation",
    "example",
    "diagram",
    "chart",
    "map",
    "experiment",
    "simulationConfiguration",
    "translation",
    "curriculumMapping",
    "questionGenerator",
  ];
  console.log(
    JSON.stringify(
      kinds.map((kind) => ({
        kind,
        total: latest.filter((row) => row.kind === kind).length,
        reviewed: latest.filter(
          (row) => row.kind === kind && entries.has(row.id),
        ).length,
        next: latest
          .filter((row) => row.kind === kind && !entries.has(row.id))
          .sort(order)
          .slice(0, 1)
          .map(keyOf),
      })),
      null,
      2,
    ),
  );
} else if (command === "materials") {
  assert(field, "Choose a field");
  const kinds = values.kind?.split(",") ?? [
    "course",
    "unit",
    "concept",
    "explanation",
    "example",
    "diagram",
    "chart",
    "map",
    "experiment",
    "simulationConfiguration",
    "translation",
    "curriculumMapping",
    "questionGenerator",
  ];
  for (const { number, row } of rowsBetween(
    selected
      .filter((x) => kinds.includes(x.kind))
      .sort((a, b) => a.kind.localeCompare(b.kind, "en") || order(a, b)),
  )) {
    console.log(
      `${number} ${row.kind} ${row.id}@${row.revision} | ${JSON.stringify(row.data)}`,
    );
    if (row.kind === "example")
      console.log("  solution", JSON.stringify(linked(row, "solution")?.data));
    if (row.kind === "translation")
      console.log("  original", JSON.stringify(linked(row, "original")?.data));
  }
} else if (command === "sources") {
  assert(field);
  const keys = new Set(selected.map(identity));
  const attached = registry.sources.filter((s) => keys.has(identity(s.target)));
  const urls = new Map<string, typeof attached>();
  for (const source of attached)
    if (/^https?:\/\//u.test(source.locator ?? "")) {
      const list = urls.get(source.locator!) ?? [];
      list.push(source);
      urls.set(source.locator!, list);
    }
  console.log(
    JSON.stringify(
      {
        sources: attached.length,
        rights: registry.rights.filter((r) => keys.has(identity(r.target)))
          .length,
        urls: [...urls.entries()].map(([url, rows]) => ({
          url,
          title: rows[0]!.title,
          targets: rows.map((row) => identity(row.target)),
        })),
        references: selected
          .filter((row) => row.kind === "reference")
          .map((row) => ({
            ...keyOf(row),
            locator: row.data.locator,
            title: row.title,
          })),
      },
      null,
      2,
    ),
  );
} else if (
  command === "summary" ||
  command === "review-queue" ||
  command === "revisions" ||
  command === "recheck"
) {
  const results = await questionReviews();
  const inventory = JSON.parse(
    (await checkedFile(join(root, "inventory.json"))).toString("utf8"),
  ) as { records: EditionKey[] };
  for (const key of inventory.records) confirmEdition(key);
  const currentQuestions = new Map(
    questions(latest).map((row) => [row.id, row]),
  );
  const reviewedById = new Map(results.map((row) => [row.id, row]));
  const changed = results.filter(
    (entry) => currentQuestions.get(entry.id)?.revision !== entry.revision,
  );
  const rechecked = new Set<string>();
  for (const file of (await readdir(root)).filter((name) =>
    /^recheck-\d+\.json$/u.test(name),
  )) {
    const entries = JSON.parse(
      (await checkedFile(join(root, file))).toString("utf8"),
    ) as QuestionReview[];
    for (const entry of entries) {
      const row = confirmEdition(entry);
      for (const [role, key] of [
        ["answer", entry.registeredAnswer],
        ["solution", entry.registeredFeedback],
        ["grading", entry.registeredGrading],
      ] as const) {
        assert.equal(linked(row, role), confirmEdition(key));
      }
      if (currentQuestions.get(row.id)?.revision === row.revision)
        rechecked.add(row.id);
    }
  }
  if (command === "recheck") {
    const input = await readInput();
    assert(Array.isArray(input));
    const entries = input.map((entry: unknown) => {
      assert(
        Array.isArray(entry) &&
          entry.length === 3 &&
          typeof entry[0] === "string" &&
          typeof entry[1] === "string" &&
          typeof entry[2] === "string" &&
          entry[2].trim(),
      );
      const row = currentQuestions.get(entry[0]);
      assert(row && changed.some((x) => x.id === row.id));
      const answer = linked(row, "answer"),
        feedback = linked(row, "solution"),
        grading = linked(row, "grading");
      assert(answer && feedback && grading);
      const keyMatch = independentKeyMatches(row, answer, entry[1]);
      assert(
        keyMatch !== false,
        "Revised key differs from the independent result",
      );
      return {
        ...keyOf(row),
        answer: entry[1],
        comparison: entry[2],
        registeredAnswer: keyOf(answer),
        registeredFeedback: keyOf(feedback),
        registeredGrading: keyOf(grading),
        keyMatch,
        outcome: "matched",
      };
    });
    assert.equal(new Set(entries.map((x) => x.id)).size, entries.length);
    await writePrivate(`recheck-${registry.records.length}.json`, entries);
    console.log(JSON.stringify({ rechecked: entries.length }));
  } else if (command === "revisions") {
    for (const entry of changed) {
      const row = currentQuestions.get(entry.id)!;
      console.log(
        JSON.stringify({
          before: keyOf(confirmEdition(entry)),
          after: keyOf(row),
          prompt: row.data.prompt,
          practice: row.data.practice,
          answer: linked(row, "answer")?.data,
          feedback: linked(row, "solution")?.data.feedback,
          grade: linked(row, "grading")?.data.policy,
        }),
      );
    }
  } else if (command === "review-queue") {
    const queue = [...currentQuestions.values()].map((row) => {
      const review = reviewedById.get(row.id);
      const pending = [
        "independent academic review",
        "language review",
        "rights verification",
        "publication approval",
      ];
      if (!review || review.outcome === "uncertain")
        pending.push("content review");
      if (
        (review?.revision !== row.revision ||
          review.outcome === "correction") &&
        !rechecked.has(row.id)
      )
        pending.push("exact corrected edition recheck");
      if (row.risk === "high")
        pending.push(
          "professional validity review; excluded from candidate selection",
        );
      return {
        ...keyOf(row),
        field: row.disciplines[0],
        unit: unit(row),
        risk: row.risk,
        state: row.state,
        pending,
        review: review?.outcome ?? "unreviewed",
      };
    });
    await writePrivate(
      `question-review-queue-${registry.records.length}-${rechecked.size}.json`,
      {
        publicApproval: 0,
        queues: queue,
      },
    );
    console.log(
      JSON.stringify({
        independentReviewQueue: queue.filter((row) => row.risk !== "high")
          .length,
        professionalReviewQueue: queue.filter((row) => row.risk === "high")
          .length,
        publicationApproved: 0,
      }),
    );
  } else
    console.log(
      JSON.stringify(
        {
          reviewed: results.length,
          remaining: currentQuestions.size - results.length,
          originalKeysMatch: results.filter((entry) => {
            const question = exact.get(identity(entry));
            const answer = question && linked(question, "answer");
            if (!question || !answer) return false;
            return (
              independentKeyMatches(question, answer, entry.answer) === true
            );
          }).length,
          revisedAfterReview: changed.length,
          revisedRechecked: rechecked.size,
          preservedBaselineLatest: inventory.records.length,
          registryExact: registry.records.length,
          verifiedRights: registry.rights.filter((row) => row.verified).length,
          reviews: registry.reviews.length,
          approvals: registry.approvals.length,
          matched: results.filter((x) => x.outcome === "matched").length,
          correction: results.filter((x) => x.outcome === "correction").length,
          uncertain: results.filter((x) => x.outcome === "uncertain").length,
          byField: fields.map((field) => ({
            field,
            reviewed: results.filter((x) => x.field === field).length,
            total: questions(latest).filter((x) =>
              x.disciplines.includes(field),
            ).length,
          })),
          byLevel: Array.from({ length: 10 }, (_, level) => ({
            level,
            reviewed: results.filter((x) => x.level === level).length,
            total: questions(latest).filter(
              (x) => (x.data.practice as { level: number }).level === level,
            ).length,
          })),
        },
        null,
        2,
      ),
    );
} else if (command === "automatic") {
  const view: PublicRecord[] = registry.records.map((row) => ({
    ...row,
    fingerprint: fingerprint(row),
    sources: [],
  }));
  const day = new Date().toISOString().slice(0, 10),
    bank = buildBank(view, day);
  assert.equal(
    bank.fixed.length,
    questions(latest).filter((row) => row.risk !== "high").length,
  );
  const grades = gradingProjection(view, bank.fixed, day);
  let correct = 0,
    wrong = 0,
    manual = 0;
  for (const [i, item] of grades.entries()) {
    assert(item);
    const prompt = bank.fixed[i]!.prompts[0]!,
      { model, policies } = item.bundle,
      rule = policies[0]!.policy.rule,
      choices = prompt.choices?.map((c) => c.id) ?? [];
    assert.equal(item.feedback.content.answer, model.response);
    if (rule.kind === "manual") {
      assert(
        "state" in
          compare(
            prompt,
            { kind: "text", value: "review response" },
            model,
            rule,
            1,
            choices,
          ),
      );
      manual++;
      continue;
    }
    if (rule.kind === "choice" || rule.kind === "multiple") {
      const result = compare(
        prompt,
        { kind: "choice", ids: model.choices! },
        model,
        rule,
        1,
        choices,
      );
      assert("earned" in result && result.earned === 1);
      correct++;
      const invalid = choices.find((c) => !model.choices!.includes(c));
      if (invalid) {
        const result = compare(
          prompt,
          { kind: "choice", ids: [invalid] },
          model,
          rule,
          1,
          choices,
        );
        assert("earned" in result && result.earned === 0);
        wrong++;
      }
    } else if (rule.kind === "cells") {
      assert(model.cells);
      const result = compare(
        prompt,
        {
          kind: "cells",
          values: Object.fromEntries(
            choices.map((id, i) => [id, model.cells![rule.slots[i]!.id]![0]!]),
          ),
        },
        model,
        rule,
        1,
        choices,
      );
      assert("earned" in result && result.earned === 1);
      correct++;
      const incorrect = compare(
        prompt,
        {
          kind: "cells",
          values: Object.fromEntries(
            choices.map((id) => [id, model.cells![rule.slots[0]!.id]![0]!]),
          ),
        },
        model,
        rule,
        1,
        choices,
      );
      assert("state" in incorrect || incorrect.earned === 0);
      wrong++;
    } else if (rule.kind === "numeric") {
      const result = compare(
        prompt,
        { kind: "text", value: model.response },
        model,
        rule,
        1,
        choices,
      );
      assert("earned" in result && result.earned === 1);
      correct++;
      const incorrect = compare(
        prompt,
        { kind: "text", value: "invalid" },
        model,
        rule,
        1,
        choices,
      );
      assert("state" in incorrect || incorrect.earned === 0);
      wrong++;
    } else throw new Error("Unexamined grading rule " + rule.kind);
  }
  const labs = projectLabs(view).filter(({ row }) =>
    latest.some((x) => identity(x) === identity(row)),
  );
  let labCases = 0,
    invalidLabInputs = 0;
  for (const lab of labs) {
    const options = { signal: new AbortController().signal };
    const result = await runLab(lab.config, lab.defaults, 1238233, options);
    assert.deepEqual(result.rows, lab.baseline);
    labCases++;
    for (const variable of lab.config.variables) {
      const inputs =
        lab.config.model === "evidence"
          ? Array.from({ length: lab.config.samples }, (_, i) => i + 1)
          : [variable.minimum, variable.maximum];
      for (const value of inputs) {
        const parameters = {
          ...lab.defaults,
          [variable.key]: { value, unit: variable.unit },
        };
        const observed = await runLab(lab.config, parameters, 1238233, options);
        assert.equal(observed.rows.length, lab.config.samples);
        assert(
          observed.rows.every(
            (row) => Number.isFinite(row.x) && Number.isFinite(row.y),
          ),
        );
        if (lab.config.model === "evidence") {
          assert.deepEqual(
            observed.rows.map((row) => row.y),
            inputs.map((index) => Number(index === value)),
          );
          assert.deepEqual(
            observed.rows.map((row) => row.detail),
            lab.config.series!.map((row) => row.detail),
          );
        }
        labCases++;
      }
      await assert.rejects(
        runLab(
          lab.config,
          {
            ...lab.defaults,
            [variable.key]: {
              value: variable.maximum + 1,
              unit: variable.unit,
            },
          },
          1238233,
          options,
        ),
      );
      invalidLabInputs++;
    }
  }
  let generators = 0;
  for (const rule of bank.rules) {
    const prepared = await prepareRule(rule);
    for (let seed = 0; seed < 128; seed++) {
      const result = await generate(rule, seed, prepared);
      assert(result.verification.answer && result.verification.reasoning);
      generators++;
    }
  }
  const candidate = publication(registry, {
    id: "dev30-audit",
    asOf: day,
    channel: "public",
  });
  assert(
    candidate.records.every(
      (row) => !latest.some((item) => identity(item) === identity(row)),
    ),
  );
  const evidence = {
    questions: questions(latest).length,
    projected: bank.fixed.length,
    highRiskExcluded: questions(latest).length - bank.fixed.length,
    correct,
    wrong,
    manual,
    labs: labs.length,
    labCases,
    invalidLabInputs,
    generatorRules: bank.rules.length,
    generatorChecks: generators,
    publicLearning: 0,
    bytes: {
      records: Buffer.byteLength(canonical(latest)),
      questions: Buffer.byteLength(canonical(questions(latest))),
      translations: Buffer.byteLength(
        canonical(latest.filter((x) => x.kind === "translation")),
      ),
      lessons: Buffer.byteLength(
        canonical(
          latest.filter((x) =>
            ["unit", "course", "concept", "explanation", "example"].includes(
              x.kind,
            ),
          ),
        ),
      ),
      answers: Buffer.byteLength(
        canonical(
          latest.filter((x) =>
            [
              "answer",
              "answerExplanation",
              "gradingContract",
              "rubric",
            ].includes(x.kind),
          ),
        ),
      ),
      mediaLabs: Buffer.byteLength(
        canonical(
          latest.filter((x) =>
            [
              "chart",
              "map",
              "diagram",
              "experiment",
              "experimentModule",
              "simulationConfiguration",
            ].includes(x.kind),
          ),
        ),
      ),
    },
  };
  console.log(JSON.stringify(evidence, null, 2));
} else
  throw new Error(
    "Use inventory, questions, solutions, answers, record, materials, material-record, material-summary, sources, summary, review-queue, revisions, recheck, or automatic",
  );
