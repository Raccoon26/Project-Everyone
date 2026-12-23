import assert from "node:assert/strict";
import { lstat, readFile, realpath, writeFile, rename } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";
import {
  fingerprint,
  sha256,
} from "../packages/content-schema/src/canonical.ts";
import { change } from "../packages/content-schema/src/editorial.ts";
import {
  identity,
  recordSchema,
  type ContentRecord,
} from "../packages/content-schema/src/model.ts";
import { readWorkspace } from "./content-input.ts";
import {
  checkedDirectory,
  checkedFile,
} from "../packages/content-schema/src/snapshot.ts";

type Candidate = {
  unit: string;
  area: string;
  level: number;
  territory: string;
  prerequisite: string;
  requires: string[];
};
type FieldPlan = {
  discipline: string;
  foundation: string;
  foundationArea: string;
  first?: Omit<Candidate, "unit" | "area">;
  next: Candidate[];
};
type RankedCandidate = Candidate & {
  discipline: string;
  title: string;
  currentUnits: number;
  currentQuestions: number;
  areaUnits: number;
  fieldLevelUnits: number;
  globalLevelUnits: number;
  fieldTerritorialMappings: number;
  territorialMappings: number;
  regionalPriority: number;
  priorityIndex: number;
};
type Ledger = {
  schemaVersion: number;
  batches: {
    id: string;
    sha256: string;
    rows: { discipline: string; records: number }[];
  }[];
  localizationBatches?: {
    id: string;
    path: string;
    sha256: string;
    records: number;
  }[];
  qualityBatches?: {
    id: string;
    path: string;
    sha256: string;
    records: number;
  }[];
  planning?: unknown;
};
const { values } = parseArgs({
  options: { save: { type: "boolean" }, size: { type: "string" } },
});
const size = Number(values.size ?? 2);
assert.ok(Number.isSafeInteger(size) && size > 0);
const root = ".content-store/dev21";
await checkedDirectory(root);
const ledgerPath = "docs/content/production-ledger.json";
const ledger = JSON.parse(await readFile(ledgerPath, "utf8")) as Ledger;
const plan = JSON.parse(
  await readFile("docs/content/production-plan.json", "utf8"),
) as {
  schemaVersion: number;
  targets: {
    initialQuestionTarget: number;
    question: number;
    unit: number;
    example: number;
    questionGenerator: number;
    experiment: number;
    questionMilestones: number[];
  };
  fields: FieldPlan[];
};
assert.equal(ledger.schemaVersion, 1);
assert.equal(plan.schemaVersion, 1);
assert.ok(
  Number.isSafeInteger(plan.targets.initialQuestionTarget) &&
    plan.targets.initialQuestionTarget > 0 &&
    plan.targets.initialQuestionTarget <= plan.targets.question,
  "Invalid initial production target",
);
const { registry } = await readWorkspace();
const disciplines = registry.records.filter((row) => row.kind === "discipline");
const known = new Set(disciplines.map((row) => row.id));
assert.equal(
  new Set(plan.fields.map((field) => field.discipline)).size,
  plan.fields.length,
);
assert.ok(plan.fields.every((field) => known.has(field.discipline)));
const fields = new Map(plan.fields.map((field) => [field.discipline, field]));
const unitAreas = new Map<string, string>();
const plannedIds = new Set<string>();
const plannedPrerequisites = new Map<string, string[]>();
for (const field of plan.fields) {
  for (const candidate of [
    {
      unit: field.foundation,
      area: field.foundationArea,
      requires: field.first?.requires ?? [],
    },
    ...field.next,
  ]) {
    assert.match(candidate.unit, /^[a-z0-9][a-z0-9-]+$/u);
    const id = "unit:" + candidate.unit;
    assert.ok(!plannedIds.has(id), "Duplicate planned unit " + id);
    plannedIds.add(id);
    unitAreas.set(id, candidate.area);
    const required = candidate.requires.map((key) => {
      assert.match(key, /^unit:[a-z0-9][a-z0-9-]+@[1-9][0-9]*$/u);
      return key.split("@")[0]!;
    });
    plannedPrerequisites.set(id, required);
  }
}
// Detect cyclic prerequisites in the proposed curriculum before any writing.
const children = new Map<string, string[]>();
const indegree = new Map<string, number>();
for (const [id, required] of plannedPrerequisites) {
  const internal = [...new Set(required.filter((key) => plannedIds.has(key)))];
  indegree.set(id, internal.length);
  for (const key of internal) {
    const group = children.get(key) ?? [];
    group.push(id);
    children.set(key, group);
  }
}
const available = [...indegree]
  .filter(([, count]) => count === 0)
  .map(([id]) => id);
for (let i = 0; i < available.length; i++) {
  const id = available[i]!;
  for (const child of children.get(id) ?? []) {
    const count = indegree.get(child)! - 1;
    indegree.set(child, count);
    if (count === 0) available.push(child);
  }
}
assert.equal(available.length, plannedIds.size, "Cyclic planned prerequisites");

const kinds = [
  "course",
  "unit",
  "concept",
  "explanation",
  "question",
  "example",
  "questionGenerator",
  "translation",
  "experiment",
] as const;
type CountKind = (typeof kinds)[number];
const totals = Object.fromEntries(kinds.map((kind) => [kind, 0])) as Record<
  CountKind,
  number
>;
const blank = () => Array<number>(10).fill(0);
const coverage = disciplines.map((discipline) => ({
  discipline: discipline.id,
  title: discipline.title,
  records: 0,
  units: 0,
  questions: 0,
  levels: blank(),
  questionLevels: blank(),
  areas: {} as Record<string, number>,
  territories: {} as Record<string, number>,
}));
const byField = new Map(coverage.map((row) => [row.discipline, row]));
const levels = blank(),
  questionLevels = blank();
const territories: Record<string, number> = {};
const states: Record<string, number> = {};
let exactRecords = 0,
  structuredVisuals = 0,
  questionRevisions = 0;
const dbPath = resolve(".content-store/dev20-authoring/editorial.sqlite");
await checkedDirectory(".content-store/dev20-authoring");
const dbInfo = await lstat(dbPath);
assert.ok(
  dbInfo.isFile() &&
    !dbInfo.isSymbolicLink() &&
    dbInfo.nlink === 1 &&
    (await realpath(dbPath)) === dbPath,
);
const db = new DatabaseSync(dbPath, {
  readOnly: true,
});
const registeredBatches = [
  ...ledger.batches.map((entry) => {
    assert.match(entry.id, /^dev21-batch-\d{2,}$/u);
    return {
      id: entry.id,
      path: `${root}/${entry.id.slice(6)}/registration.json`,
      sha256: entry.sha256,
      records: entry.rows.reduce((sum, row) => sum + row.records, 0),
      translationsOnly: false,
    };
  }),
  ...(ledger.localizationBatches ?? []).map((entry) => {
    if (/^dev22-localization-\d+$/u.test(entry.id)) {
      assert.match(
        entry.path,
        /^\.content-store\/dev22\/(?:[a-z0-9-]+\/)*registration\.json$/u,
      );
    } else {
      const match = /^lq03[a-z]+-(\d{2,})$/u.exec(entry.id);
      assert(match, "Unknown localization batch identity");
      assert.equal(
        entry.path,
        `.content-store/lq-03/batch-${match[1]}/registration.json`,
      );
    }
    return { ...entry, translationsOnly: true };
  }),
  ...(ledger.qualityBatches ?? []).map((entry) => {
    assert.match(
      entry.path,
      /^\.content-store\/(?:dev30\/(?:math-corrections|corrections-[a-z0-9-]+)|release01a\/japanese-registration|localization-quality-01\/registration(?:-[a-z0-9-]+)?)\.json$/u,
    );
    return {
      ...entry,
      translationsOnly: !entry.path.startsWith(".content-store/dev30/"),
    };
  }),
];
try {
  const stored = db.prepare(
    "SELECT body FROM records WHERE id=? AND revision=?",
  );
  const seenRegistered = new Set<string>();
  for (const entry of registeredBatches) {
    const file = entry.path;
    assert.ok((await lstat(file)).size <= 4 * 1024 * 1024);
    const bytes = await checkedFile(file);
    assert.equal(sha256(bytes), entry.sha256, entry.id);
    const batch = change.parse({
      ...JSON.parse(bytes.toString("utf8")),
      action: "batch",
      reason: "Production inventory",
      dryRun: true,
    });
    assert.equal(batch.action, "batch");
    assert.equal(batch.records.length, entry.records);
    for (const input of batch.records) {
      const raw = recordSchema.parse(input);
      const registeredKey = identity(raw);
      assert(
        !seenRegistered.has(registeredKey),
        "Duplicate ledger revision " + registeredKey,
      );
      seenRegistered.add(registeredKey);
      if (entry.translationsOnly) assert.equal(raw.kind, "translation");
      const found = stored.get(raw.id, raw.revision);
      assert.ok(found, "Missing registered " + raw.id);
      const actual = JSON.parse(String(found.body)) as ContentRecord;
      assert.equal(fingerprint(actual), fingerprint(raw), raw.id);
      assert.equal(actual.origin, "authored");
      if (raw.kind === "question" && raw.revision > 1) questionRevisions++;
      states[actual.state] = (states[actual.state] ?? 0) + 1;
      exactRecords++;
      for (const id of actual.disciplines) {
        const coverageRow = byField.get(id);
        if (coverageRow) coverageRow.records++;
      }
    }
  }
  const actualCount = db
    .prepare(
      "SELECT COUNT(*) n FROM records WHERE json_extract(body,'$.origin')='authored' AND json_extract(body,'$.purpose')='learning'",
    )
    .get();
  assert.equal(
    Number(actualCount?.n),
    exactRecords,
    "Reconcile registered learning revisions with the ledger before selecting a new batch",
  );
  const latest =
    db.prepare(`SELECT body FROM records r WHERE json_extract(r.body,'$.origin')='authored'
    AND json_extract(r.body,'$.purpose')='learning'
    AND NOT EXISTS (SELECT 1 FROM records n WHERE n.id=r.id AND n.revision>r.revision)
    AND r.state NOT IN ('ARCHIVED','WITHDRAWN','DEPRECATED') ORDER BY r.id`);
  for (const entry of latest.iterate()) {
    const row = JSON.parse(String(entry.body)) as ContentRecord;
    if (Object.hasOwn(totals, row.kind)) totals[row.kind as CountKind]++;
    if (
      (row.kind === "chart" && row.data.plot) ||
      (["diagram", "map"].includes(row.kind) && row.data.drawing)
    )
      structuredVisuals++;
    const level = Number(
      row.kind === "question"
        ? (row.data.practice as { level?: number } | undefined)?.level
        : row.data.level,
    );
    const validLevel = Number.isInteger(level) && level >= 0 && level <= 9;
    if (row.kind === "unit" && validLevel)
      levels[level] = (levels[level] ?? 0) + 1;
    if (row.kind === "question" && validLevel)
      questionLevels[level] = (questionLevels[level] ?? 0) + 1;
    const territory =
      row.scope.kind === "international"
        ? "international"
        : row.scope.kind === "subdivision"
          ? row.scope.subdivision
          : row.scope.country;
    if (row.kind === "curriculumMapping")
      territories[territory] = (territories[territory] ?? 0) + 1;
    for (const discipline of row.disciplines) {
      const item = byField.get(discipline);
      if (!item) continue;
      if (row.kind === "unit") {
        item.units++;
        if (validLevel) item.levels[level] = (item.levels[level] ?? 0) + 1;
        const area = unitAreas.get(row.id) ?? "분류 검토 대기";
        item.areas[area] = (item.areas[area] ?? 0) + 1;
      }
      if (row.kind === "question") {
        item.questions++;
        if (validLevel)
          item.questionLevels[level] = (item.questionLevels[level] ?? 0) + 1;
      }
      if (row.kind === "curriculumMapping")
        item.territories[territory] = (item.territories[territory] ?? 0) + 1;
    }
  }
  const unit = db.prepare(
    "SELECT 1 FROM records WHERE id=? AND revision=? AND state NOT IN ('ARCHIVED','WITHDRAWN','DEPRECATED')",
  );
  const knownUnit = db.prepare("SELECT 1 FROM records WHERE id=? LIMIT 1");
  const exists = (id: string) => Boolean(knownUnit.get("unit:" + id));
  const ready: RankedCandidate[] = [];
  const waiting: (RankedCandidate & { missing: string[] })[] = [];
  for (const [index, field] of plan.fields.entries()) {
    const stat = byField.get(field.discipline)!;
    const first = field.first && {
      ...field.first,
      unit: field.foundation,
      area: field.foundationArea,
    };
    const candidates = [...(first ? [first] : []), ...field.next];
    for (const candidate of candidates) {
      assert.ok(
        Number.isInteger(candidate.level) &&
          candidate.level >= 0 &&
          candidate.level <= 9,
      );
      if (exists(candidate.unit)) continue;
      const missing = candidate.requires.filter((key) => {
        const [id, revision] = key.split("@");
        assert.ok(id && revision, "Invalid prerequisite " + key);
        return !unit.get(id, Number(revision));
      });
      if (first && candidate.unit !== first.unit && !exists(first.unit))
        missing.push("unit:" + first.unit + "@1");
      const fieldTerritorialMappings =
        stat.territories[candidate.territory] ?? 0;
      let regionalPriority = 1;
      if (candidate.territory !== "international")
        regionalPriority = fieldTerritorialMappings === 0 ? 0 : 2;
      const choice = {
        discipline: field.discipline,
        title: stat.title,
        ...candidate,
        currentUnits: stat.units,
        currentQuestions: stat.questions,
        areaUnits: stat.areas[candidate.area] ?? 0,
        fieldLevelUnits: stat.levels[candidate.level] ?? 0,
        globalLevelUnits: levels[candidate.level] ?? 0,
        fieldTerritorialMappings,
        territorialMappings: territories[candidate.territory] ?? 0,
        regionalPriority,
        priorityIndex: index,
      };
      if (missing.length) waiting.push({ ...choice, missing });
      else ready.push(choice);
    }
  }
  ready.sort(
    (a, b) =>
      a.currentUnits - b.currentUnits ||
      // Complete the already-sequenced first coverage of every field, then use
      // observed area, LEVEL and territory gaps to order extensions.
      (a.currentUnits === 0 && b.currentUnits === 0
        ? a.priorityIndex - b.priorityIndex
        : 0) ||
      a.areaUnits - b.areaUnits ||
      a.fieldLevelUnits - b.fieldLevelUnits ||
      a.globalLevelUnits - b.globalLevelUnits ||
      // A relevant country/subdivision with no field mapping is an actual
      // regional gap; international content has no such mapping to count.
      a.regionalPriority - b.regionalPriority ||
      a.fieldTerritorialMappings - b.fieldTerritorialMappings ||
      a.territorialMappings - b.territorialMappings ||
      a.currentQuestions - b.currentQuestions ||
      a.priorityIndex - b.priorityIndex,
  );
  const next = [];
  const selected = new Set<string>();
  for (const candidate of ready) {
    if (selected.has(candidate.discipline)) continue;
    const { priorityIndex, ...rest } = candidate;
    void priorityIndex;
    selected.add(candidate.discipline);
    next.push({
      ...rest,
      reason: `${candidate.title} 등록 단원 ${candidate.currentUnits}개·문항 ${candidate.currentQuestions}개, 하위 범위 ${candidate.areaUnits}개, 해당 LEVEL ${candidate.fieldLevelUnits}개(전체 ${candidate.globalLevelUnits}개), ${candidate.territory === "international" ? "국제 공통 원고 후보" : `지역 ${candidate.territory}의 교육과정 후보 매핑 ${candidate.fieldTerritorialMappings}개(전체 ${candidate.territorialMappings}개)`}. 선수 지식: ${candidate.prerequisite}.`,
    });
    if (next.length === size) break;
  }
  const milestone =
    plan.targets.questionMilestones.find(
      (target) => totals.question < target,
    ) ?? null;
  const lastCompleted = ledger.batches.at(-1)?.id ?? null;
  const checkpoint = {
    schemaVersion: 1,
    asOf: new Date().toISOString().slice(0, 10),
    lastCompleted,
    initialProduction: {
      questionTarget: plan.targets.initialQuestionTarget,
      remainingQuestions: Math.max(
        0,
        plan.targets.initialQuestionTarget - totals.question,
      ),
      targetReached: totals.question >= plan.targets.initialQuestionTarget,
    },
    segment:
      milestone === null
        ? "complete"
        : plan.targets.questionMilestones.indexOf(milestone) + 1,
    milestone,
    remainingInSegment: milestone === null ? 0 : milestone - totals.question,
    remaining: Object.fromEntries(
      (
        [
          "question",
          "unit",
          "example",
          "questionGenerator",
          "experiment",
        ] as const
      ).map((kind) => [kind, Math.max(0, plan.targets[kind] - totals[kind])]),
    ),
    totals,
    exactRecords,
    questionRevisions,
    structuredVisuals,
    states,
    levels,
    questionLevels,
    territories,
    coverage,
    nextBatch: lastCompleted
      ? `dev21-batch-${String(Number(lastCompleted.slice(12)) + 1).padStart(2, "0")}`
      : "dev21-batch-01",
    next,
    waitingForPrerequisites: waiting.map(({ unit, missing }) => ({
      unit,
      missing,
    })),
    needsPlanning: coverage
      .filter(
        (row) =>
          !fields.has(row.discipline) ||
          (!ready.some((c) => c.discipline === row.discipline) &&
            !waiting.some((c) => c.discipline === row.discipline)),
      )
      .map((row) => row.discipline),
  };
  if (values.save) {
    assert.ok(
      next.length || milestone === null,
      "Extend the educational plan for the next available areas before continuing",
    );
    const checkpointPath = `${root}/production-checkpoint.json`;
    // The ledger references every bounded private input by SHA-256; retain
    // those manifests in the checkpoint rather than duplicating private IDs.
    const saved = {
      ...checkpoint,
      manifests: registeredBatches.map(({ id, sha256, path }) => ({
        id,
        sha256,
        path,
      })),
    };
    const checkpointTemporary = checkpointPath + "." + randomUUID() + ".tmp";
    await writeFile(
      checkpointTemporary,
      JSON.stringify(saved, null, 2) + "\n",
      { flag: "wx" },
    );
    await rename(checkpointTemporary, checkpointPath);
    ledger.planning = checkpoint;
    const ledgerTemporary = ledgerPath + "." + randomUUID() + ".tmp";
    await writeFile(ledgerTemporary, JSON.stringify(ledger, null, 2) + "\n", {
      flag: "wx",
    });
    await rename(ledgerTemporary, ledgerPath);
  }
  console.log(JSON.stringify(checkpoint, null, 2));
} finally {
  db.close();
}
