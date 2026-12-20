import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  writeFile,
  readFile,
  stat,
  realpath,
} from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { canonical, sha256 } from "../packages/content-schema/src/canonical.ts";
import {
  identity,
  type ContentRecord,
} from "../packages/content-schema/src/model.ts";
import { validateRegistry } from "../packages/content-schema/src/validation.ts";
import { publication } from "../packages/content-schema/src/publication.ts";
import {
  stageRelease,
  verifySnapshot,
  activateRelease,
  activeSnapshot,
} from "../packages/content-schema/src/snapshot.ts";
import { buildBank } from "../packages/assessment-engine/src/bank.ts";
import {
  generate,
  prepareRule,
} from "../packages/assessment-engine/src/generate.ts";
import { selectQuestions } from "../packages/assessment-engine/src/session.ts";
import {
  addRevision,
  record,
  ref,
  reviewed,
  testRelease,
} from "../tests/fixtures/content-engine.ts";

const goals = [1000, 10000, 100000, 500000, 1000000, 2000000];
const maximum = Number(process.argv[2] ?? 1000);
const partitionSize = Number(process.argv[3] ?? 20000);
const from = Number(process.argv[4] ?? 0);
if (
  !goals.includes(maximum) ||
  !Number.isSafeInteger(partitionSize) ||
  partitionSize < 1000 ||
  partitionSize > 50000 ||
  partitionSize % 1000 ||
  !Number.isSafeInteger(from) ||
  from < 0 ||
  from >= maximum ||
  from % 1000
)
  throw new Error(
    "Choose a milestone, 1,000–50,000 partition size in increments of 1,000, and an optional completed count",
  );
const repository = await realpath(resolve(import.meta.dirname, ".."));
const output = resolve(
  repository,
  process.env.PE_RELEASE_SCALE_OUTPUT ?? "test-results/release-scale",
);
if (!output.startsWith(repository + sep))
  throw new Error("Scale data must stay in the repository");
await mkdir(output, { recursive: true });
const safe = await realpath(output);
if (!safe.startsWith(repository + sep))
  throw new Error("Scale data must stay in the repository");
const root = await mkdtemp(join(safe, "release-"));
const seen = new DatabaseSync(join(root, "synthetic-keys.sqlite"));
seen.exec(
  "CREATE TABLE measured(id TEXT PRIMARY KEY, revision INTEGER NOT NULL, kind TEXT NOT NULL) WITHOUT ROWID",
);
const register = seen.prepare("INSERT INTO measured VALUES (?, ?, ?)");
const tracked = new Set([
  "question",
  "unit",
  "example",
  "questionGenerator",
  "experiment",
]);
const languages = ["en", "ko", "ja", "fr", "ar"];
const themes = [
  "diagram",
  "sequence",
  "sample",
  "comparison",
  "observation",
  "classification",
  "ratio",
  "model",
  "evidence",
  "pattern",
  "table",
];
const time = () => performance.now();
const elapsed = (start: number) => Math.round((time() - start) * 10) / 10;

function fixtures(first: number, count: number) {
  const partition = `p-${first}`;
  const disciplines = Array.from({ length: 22 }, (_, index) =>
    record(`discipline:${String(index + 1).padStart(2, "0")}`, "discipline", {
      intro: `Synthetic discipline ${index + 1}`,
    }),
  );
  const records = [...disciplines];
  const framework = record(`level-framework:${partition}`, "levelFramework", {
    code: "test",
    system: "common",
    levels: Array.from({ length: 10 }, (_, level) => ({
      code: String(level),
      label: `Synthetic level ${level}`,
    })),
  });
  const curriculum = record(
    `curriculum:${partition}`,
    "curriculum",
    { authority: "Synthetic test authority", year: 2025 },
    { links: [ref("framework", framework)] },
  );
  const nextCurriculum = addRevision(curriculum, {
    data: { ...curriculum.data, year: 2026 },
  });
  const module = record(`experiment-module:${partition}`, "experimentModule", {
    moduleKey: "synthetic",
    contractVersion: 1,
    description: "Synthetic contract only",
  });
  const diagram = record(`diagram:${partition}`, "diagram", {
    alt: "Synthetic comparison diagram",
    description: "Two labelled sample groups",
  });
  const chart = record(`chart:${partition}`, "chart", {
    alt: "Synthetic measurements",
    series: [{ label: "Series A", values: [first, first + 2, first + 5] }],
  });
  records.push(framework, curriculum, nextCurriculum, module, diagram, chart);
  const courses = new Map<string, ContentRecord>();
  const validity = {
    asOf: "2026-06-01",
    effectiveOn: "2026-01-01",
    reviewedOn: "2026-01-01",
    reviewBy: "2027-01-01",
  };
  let prior: ContentRecord | undefined;
  for (
    let unitIndex = first / 20;
    unitIndex < (first + count) / 20;
    unitIndex++
  ) {
    // Keep adjacent units in the same subject/language as a real course.
    // Spreading every tiny partition across all subject-language pairs creates
    // thousands of nearly empty content shards and distorts the file budget.
    const cohort = Math.floor(unitIndex / 1000);
    const subject = disciplines[cohort % disciplines.length]!;
    const fields = {
      disciplines: [subject.id],
      locale: languages[cohort % languages.length]!,
    };
    const level = unitIndex % 10;
    const unit = record(
      `unit:scale-${unitIndex}`,
      "unit",
      {
        summary: `Synthetic ${themes[unitIndex % themes.length]} unit ${unitIndex}`,
        level,
      },
      fields,
    );
    const concept = record(
      `concept:scale-${unitIndex}`,
      "concept",
      { summary: `Synthetic concept ${unitIndex}`, level },
      { ...fields, links: prior ? [ref("prerequisite", prior)] : [] },
    );
    prior = concept;
    const group = `${subject.id.slice(-2)}-${Math.floor(unitIndex / 100)}`;
    let course = courses.get(group);
    if (!course) {
      course = record(
        `course:${partition}-${group}`,
        "course",
        {
          intro: `Synthetic course ${group}`,
          level,
          objectives: ["Validate exact references"],
          prerequisites: [],
          outline: [],
          aliases: [],
        },
        { ...fields, links: [ref("subject", subject)] },
      );
      courses.set(group, course);
      records.push(course);
    }
    course.links.push(ref("units", unit));
    unit.links.push(
      ref("concept", concept),
      ref("media", diagram),
      ref("media", chart),
    );
    records.push(unit, concept);
    const hint = record(
      `hint:scale-${unitIndex}`,
      "hint",
      {
        clue: "Compare the labels before deciding.",
        order: 0,
        beforeSubmit: true,
      },
      fields,
    );
    const explanation = record(
      `answer-explanation:scale-${unitIndex}`,
      "answerExplanation",
      {
        body: `Synthetic worked solution ${unitIndex}: identify the groups, compare the samples and state the result.`,
      },
      fields,
    );
    records.push(hint, explanation);
    for (let example = 0; example < 5; example++) {
      const value = unitIndex * 5 + example;
      records.push(
        record(
          `example:scale-${value}`,
          "example",
          {
            body: `Synthetic step 1: inspect ${themes[value % themes.length]} ${value}. Step 2: compare group ${value % 17}. Step 3: explain the observed relationship.`,
            role: "application",
          },
          {
            ...fields,
            links: [ref("concept", concept), ref("solution", explanation)],
          },
        ),
      );
    }
    if (unitIndex % 10 === 0)
      records.push(
        record(
          `question-generator:scale-${unitIndex / 10}`,
          "questionGenerator",
          {
            module: "fraction-sum",
            version: 1,
            level: 1 + ((unitIndex / 10) % 4),
            difficulty: "standard",
            type: "numeric",
            parameters: { maxDenominator: 3 + (unitIndex % 18) },
          },
          {
            ...fields,
            disciplines: [disciplines[0]!.id],
            locale: "en",
            links: [ref("unit", unit), ref("concept", concept)],
          },
        ),
      );
    if (unitIndex % 100 === 0)
      records.push(
        record(
          `experiment:scale-${unitIndex / 100}`,
          "experiment",
          {
            objective: "Compare synthetic samples",
            description: `Synthetic observation ${unitIndex}`,
          },
          {
            ...fields,
            links: [
              ref("module", module),
              ref("unit", unit),
              ref("concept", concept),
              ref("media", chart),
            ],
          },
        ),
      );
    for (let slot = 0; slot < 20; slot++) {
      const i = unitIndex * 20 + slot;
      const type = (
        [
          "numeric",
          "choice",
          "multiple",
          "boolean",
          "text",
          "proof",
          "symbolic",
        ] as const
      )[i % 7]!;
      const choices =
        type === "boolean"
          ? [
              { id: "true", text: "True" },
              { id: "false", text: "False" },
            ]
          : type === "choice" || type === "multiple"
            ? [
                { id: "a", text: "Group A" },
                { id: "b", text: "Group B" },
                { id: "c", text: "Group C" },
              ]
            : undefined;
      const sample = Math.imul(i + 1, 271828) >>> 0;
      const response =
        type === "numeric"
          ? String(sample % 1000)
          : type === "symbolic"
            ? "x+1"
            : type === "boolean"
              ? "True"
              : "Synthetic model response " + (sample % 97);
      const answer = record(
        `answer:scale-${i}`,
        "answer",
        {
          response,
          ...(choices
            ? {
                choices:
                  type === "boolean"
                    ? ["true"]
                    : type === "multiple"
                      ? ["a", "c"]
                      : ["a"],
              }
            : {}),
        },
        fields,
      );
      const question = record(
        `question:scale-${i}`,
        "question",
        {
          prompt: `Synthetic assessment ${i}: ${themes[sample % themes.length]} of sample ${sample % 10007}; compare class ${i % 31} and state the requested result.`,
          type,
          practice: {
            level,
            difficulty: (["introductory", "standard", "advanced"] as const)[
              sample % 3
            ],
            ...(choices ? { choices } : {}),
            validity,
          },
        },
        {
          ...fields,
          links: [
            ref("answer", answer),
            ref("unit", unit),
            ref("course", course),
            ref("curriculum", nextCurriculum),
            ref("concept", concept),
            ...(slot === 0
              ? [
                  ref("hint", hint),
                  ref("solution", explanation),
                  ref("media", chart),
                ]
              : []),
          ],
        },
      );
      records.push(answer, question);
      unit.links.push(ref("question", question));
      if (i === first)
        records.push(
          addRevision(question, { title: `Synthetic revised question ${i}` }),
        );
    }
    if (unitIndex % 100 === 0)
      records.push(
        record(
          `translation:scale-${unitIndex}`,
          "translation",
          {
            translatedTitle: "Synthetic translated worked example",
            body: `مادة تجريبية للمراجعة ${unitIndex}`,
            terminology: ["synthetic"],
          },
          {
            ...fields,
            locale: fields.locale === "ar" ? "en" : "ar",
            links: [ref("original", concept)],
          },
        ),
      );
  }
  const registry = reviewed(records, true);
  registry.locales = [...new Set([...registry.locales, ...languages])];
  const draft = record(`question:unapproved-${partition}`, "question", {
    prompt: "Unapproved synthetic sentinel",
    type: "text",
  });
  registry.records.push(draft);
  return { registry, draft: draft.id };
}

async function partition(first: number, count: number, milestone: boolean) {
  const location = join(root, `part-${first}`);
  const begin = time();
  const { registry, draft } = fixtures(first, count);
  const generateMs = elapsed(begin);
  const timings: {
    structureMs?: number;
    referencesMs?: number;
    extractionMs?: number;
    buildMs?: number;
  } = {};
  const checked = validateRegistry(registry, "dev23-synthetic", timings);
  const release = { ...testRelease, id: "scale-" + first };
  const stage = await stageRelease(location, checked, release, { timings });
  // stageRelease has verified every written shard against the manifest.
  // Repeat the independent disk read and local activation at each milestone.
  const published = publication(checked, release).records;
  assert.equal(
    stage.manifest.files.reduce((total, file) => total + file.items, 0),
    published.length,
  );
  let verifyMs: number | undefined;
  if (milestone) {
    const verifyStart = time();
    let verified = 0;
    await verifySnapshot(stage.path, (_file, records) => {
      verified += records.length;
    });
    assert.equal(verified, published.length);
    verifyMs = elapsed(verifyStart);
  }
  assert(!published.some((row) => row.id === draft));
  const bankStart = time();
  const bank = buildBank(published, release.asOf);
  assert.equal(bank.fixed.length, count);
  const ruleCount = bank.rules.length;
  assert.equal(ruleCount, count / 200);
  for (const rule of bank.rules)
    await generate(rule, 42, await prepareRule(rule));
  const prompt = bank.fixed.at(-1)!;
  assert.equal(prompt.prompts[0]!.key.id, prompt.row.key.id);
  const selected = await selectQuestions(
    bank.fixed.map(({ row }) => row),
    [],
    { mode: "fixed", count: 20, seed: 42, shuffle: true },
  );
  assert.equal(
    new Set(
      selected.results.map((item) => {
        assert.equal(item.kind, "fixed");
        return identity(item.row.key);
      }),
    ).size,
    20,
  );
  const bankMs = elapsed(bankStart);
  const bankDir = join(location, "bank");
  await mkdir(bankDir);
  let bankBytes = 0,
    bankFiles = 0;
  for (let i = 0; i < bank.fixed.length; i += 64) {
    const rows = bank.fixed.slice(i, i + 64).map(({ row }) => row);
    const bytes = Buffer.from(JSON.stringify(rows));
    const path = join(bankDir, `${i / 64}.json`);
    await writeFile(path, bytes, { flag: "wx" });
    assert.equal(sha256(await readFile(path)), sha256(bytes));
    bankBytes += bytes.length;
    bankFiles++;
  }
  let activationMs: number | undefined;
  if (milestone) {
    const activationStart = time();
    await activateRelease(location, release.id, checked, "test");
    assert.equal(
      (await activeSnapshot(location, "test"))?.releaseId,
      release.id,
    );
    activationMs = elapsed(activationStart);
  }
  // The persistent unique index detects accidental ID overlap across partitions
  // while shared discipline and framework records retain local reference closure.
  seen.exec("BEGIN");
  try {
    for (const { row } of bank.fixed)
      register.run(row.key.id, row.key.revision, "question");
    for (const row of published)
      if (tracked.has(row.kind) && row.kind !== "question")
        register.run(row.id, row.revision, row.kind);
    seen.exec("COMMIT");
  } catch (error) {
    seen.exec("ROLLBACK");
    throw error;
  }
  const manifestBytes = (await stat(join(stage.path, "manifest.json"))).size;
  return {
    first,
    through: first + count,
    count,
    registered: checked.records.length,
    published: published.length,
    revisions: published.filter((item) => item.kind === "question").length,
    ruleCount,
    disciplines: [
      ...new Set(bank.fixed.flatMap(({ row }) => row.facets.disciplines)),
    ],
    locales: [...new Set(bank.fixed.map(({ row }) => row.facets.locale))],
    generateMs,
    ...timings,
    verifyMs,
    bankMs,
    activationMs,
    bankFiles,
    bankBytes,
    shardFiles: stage.manifest.files.length,
    shardBytes: stage.manifest.files.reduce((sum, item) => sum + item.bytes, 0),
    manifestBytes,
    manifestSha256: sha256(canonical(stage.manifest)),
    elapsedMs: elapsed(begin),
    peakRssKiB: process.resourceUsage().maxRSS,
  };
}

console.log(
  JSON.stringify({
    root,
    from,
    maximum,
    partitionSize,
    node: process.version,
    synthetic: true,
    seed: 271828,
  }),
);
try {
  let current = from;
  for (const goal of goals.filter(
    (value) => value > from && value <= maximum,
  )) {
    while (current < goal) {
      const count = Math.min(partitionSize, goal - current);
      const result = await partition(current, count, current + count === goal);
      current += count;
      console.log(JSON.stringify({ partition: result }));
    }
    const counts = seen
      .prepare(
        "SELECT kind, count(*) AS count FROM measured GROUP BY kind ORDER BY kind",
      )
      .all();
    console.log(
      JSON.stringify({
        checkpoint: goal,
        from,
        counts,
        peakRssKiB: process.resourceUsage().maxRSS,
      }),
    );
  }
} finally {
  seen.close();
}
