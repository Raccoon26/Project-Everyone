import { beforeAll, describe, expect, it } from "vitest";
import { buildBank } from "../../packages/assessment-engine/src/bank.ts";
import { generate } from "../../packages/assessment-engine/src/generate.ts";
import { gradingProjection } from "../../packages/assessment-engine/src/grading/projection.ts";
import { publication } from "../../packages/content-schema/src/publication.ts";
import { validateRegistry } from "../../packages/content-schema/src/validation.ts";
import {
  assessEvidence,
  compose,
  nextDiagnostic,
  resultScore,
  type Blueprint,
} from "../../packages/planning-engine/src/assessment.ts";
import {
  milestones,
  schedule,
  type Calendar,
} from "../../packages/planning-engine/src/calendar.ts";
import {
  advance,
  remaining,
} from "../../packages/planning-engine/src/clock.ts";
import {
  exportBackup,
  inspectBackup,
} from "../../packages/progress-engine/src/backup.ts";
import { attemptId } from "../../packages/progress-engine/src/model.ts";
import {
  examId,
  examResultId,
} from "../../packages/progress-engine/src/planning.ts";
import { Progress } from "../../packages/progress-engine/src/progress.ts";
import {
  Conflict,
  memoryStore,
} from "../../packages/progress-engine/src/store.ts";
import { gradingRecords } from "../fixtures/grading.ts";
import { textbookFixture } from "../fixtures/learning.ts";
import { testRaster, testTone } from "../fixtures/media-bytes.ts";

const release = {
  id: "planning-fixture",
  asOf: "2026-06-01",
  channel: "test",
} as const;
let fixture: ReturnType<typeof buildBank>;
beforeAll(async () => {
  const raster = await testRaster();
  const registry = validateRegistry(
    textbookFixture((disciplines) =>
      gradingRecords(disciplines, raster.file, testTone().file),
    ).registry,
  );
  const records = publication(registry, release).records;
  fixture = buildBank(records, release.asOf);
  for (const [index, grade] of gradingProjection(
    records,
    fixture.fixed,
    release.asOf,
  ).entries())
    if (grade)
      fixture.fixed[index]!.row.assessmentPolicies = grade.bundle.policies.map(
        ({ key, context }) => ({ key, ...context }),
      );
});
const at = Date.parse("2026-12-14T04:00:00Z");
const context = { discipline: "discipline:01", level: 1 };
const blueprint = (count: number): Blueprint => ({
  id: "local-planning-test",
  revision: 1,
  purpose: "mock",
  count,
  mode: "mixed",
  seed: 314,
  order: true,
  choices: true,
  target: {},
  sections: [{ id: "a", count, points: 2, penalty: 0.5, target: {} }],
  time: { minutes: 1, extra: 0, pause: true, back: true, expiration: "submit" },
  tools: [],
  disclosure: "after-submit",
  unseen: true,
  excludeMistakes: false,
});
const calendar: Calendar = {
  start: "2026-12-14",
  target: "2027-12-14",
  weekday: [0, 60, 45, 60, 60, 45, 0],
  exceptions: [{ day: "2026-12-14", minutes: 0 }],
  dailyMaximum: 60,
  weeklyMaximum: 120,
  rest: 10,
  window: "any",
};
const bank = () =>
  [fixture.fixed.map(({ row }) => row), fixture.rules] as const;
const entry = (id: string) => ({
  key: { id, revision: 1 },
  identity: id,
  signature: "1".repeat(64),
  section: "a",
  difficulty: "standard" as const,
  points: 2,
  penalty: 0.5,
  choiceOrder: [],
  marked: false,
  opened: false,
});

describe("DEV-11 planning and assessments", () => {
  it("selects every initial discipline, the added discipline, all levels and the exact synthetic regional scope", async () => {
    const [fixed, rules] = bank();
    for (let index = 1; index <= 23; index++) {
      const discipline = "discipline:" + String(index).padStart(2, "0");
      const sample = fixed.find(({ facets }) =>
        facets.disciplines.includes(discipline),
      )!;
      expect(sample).toBeDefined();
      const selectedScope = sample.assessmentPolicies?.[0];
      const scope = selectedScope?.scope ?? sample.facets.scope;
      const target = {
        discipline,
        country: scope.kind === "international" ? undefined : scope.country,
        subdivision:
          scope.kind === "subdivision" ? scope.subdivision : undefined,
        curriculum: selectedScope?.curriculum?.id,
        exam: selectedScope?.exam?.id,
        level: sample.facets.level,
      };
      expect(
        (
          await compose(
            { ...blueprint(1), target, mode: "fixed" },
            fixed,
            rules,
          )
        ).picked,
      ).toHaveLength(1);
    }
    expect(new Set(fixed.map(({ facets }) => facets.level)).size).toBe(10);
    const regional = fixed.find(({ assessmentPolicies }) =>
      assessmentPolicies?.some(
        ({ scope }) => scope.kind === "country" && scope.country === "JP",
      ),
    )!;
    expect(regional).toBeDefined();
    const policy = regional.assessmentPolicies!.find(
      ({ scope }) => scope.kind === "country" && scope.country === "JP",
    )!;
    const target = {
      country: "JP",
      curriculum: policy.curriculum?.id,
      exam: policy.exam?.id,
    };
    expect(
      (await compose({ ...blueprint(1), target, mode: "fixed" }, fixed, rules))
        .picked[0],
    ).toMatchObject({ key: regional.key, policy: policy.key });
    expect(
      (
        await compose(
          {
            ...blueprint(1),
            target: { ...target, country: "KR" },
            mode: "fixed",
          },
          fixed,
          rules,
        )
      ).picked,
    ).toEqual([]);
  });
  it.each([20, 50, 100])(
    "composes and exactly replays a %i-item local assessment",
    async (count) => {
      const settings = blueprint(count);
      const result = await compose(settings, ...bank());
      expect(result.shortages).toEqual([]);
      expect(result.picked).toHaveLength(count);
      expect(
        result.picked.some((item) => item.key.id.startsWith("question:")),
      ).toBe(true);
      expect(
        new Set(result.picked.map(({ signature }) => signature)).size,
      ).toBe(count);
      const generated = result.picked.filter((item) => item.replay);
      expect(generated.length > 0).toBe(count > 20);
      for (const item of generated) {
        const rule = fixture.rules.find((rule) => rule.key.id === item.key.id)!;
        const replayed = await generate(rule, item.replay!.seed);
        expect(replayed.signature).toBe(item.signature);
        expect(replayed.replay).toEqual(item.replay);
      }
      expect(await compose(settings, ...bank())).toEqual(result);
    },
  );
  it("honors section quotas, locale-independent scopes and protected disclosure", async () => {
    const settings = blueprint(4);
    settings.sections = [
      {
        id: "first",
        count: 2,
        points: 5,
        penalty: 1,
        target: { discipline: "discipline:01" },
      },
      {
        id: "unavailable",
        count: 2,
        points: 1,
        penalty: 0,
        target: { discipline: "discipline:99", country: "JP" },
      },
    ];
    const result = await compose(settings, ...bank());
    expect(result.picked.map((item) => item.points)).toEqual([5, 5]);
    expect(result.shortages).toEqual([
      { section: "unavailable", available: 0, requested: 2 },
    ]);
    await expect(
      compose({ ...settings, disclosure: "protected" }, ...bank()),
    ).rejects.toThrow(/protected/i);
  });
  it("counts independent evidence without promoting repeats, skipped or assisted items", () => {
    const candidates = [
      { identity: "low", difficulty: "introductory" },
      { identity: "mid", difficulty: "standard" },
      { identity: "high", difficulty: "advanced" },
    ] as const;
    expect(nextDiagnostic(candidates, [])).toEqual(candidates[1]);
    expect(
      nextDiagnostic(candidates, [{ ...candidates[1], state: "CORRECT" }]),
    ).toEqual(candidates[2]);
    expect(
      nextDiagnostic(candidates, [{ ...candidates[1], state: "INCORRECT" }]),
    ).toEqual(candidates[0]);
    const score = { earned: 1, maximum: 1 };
    expect(
      assessEvidence([
        { ...candidates[0], state: "CORRECT", score },
        { ...candidates[0], state: "CORRECT", score },
        { ...candidates[1], state: "UNANSWERED" },
        { ...candidates[2], state: "CORRECT", score, assisted: true },
      ]),
    ).toMatchObject({ independent: 1, status: "insufficient" });
    expect(assessEvidence([])).toMatchObject({ status: "unavailable" });
    expect(
      resultScore(
        { status: "PARTIALLY_CORRECT", score: { earned: 3, maximum: 4 } },
        { points: 8, penalty: 1 },
      ),
    ).toEqual({ earned: 6, maximum: 8 });
    expect(
      resultScore(
        { status: "INCORRECT", score: { earned: 0, maximum: 4 } },
        { points: 8, penalty: 1 },
      ),
    ).toEqual({ earned: -1, maximum: 8 });
    expect(
      resultScore({ status: "DEFERRED" }, { points: 8, penalty: 1 }),
    ).toBeUndefined();
  });
  it("respects prerequisites, exception days, capacity and locked or completed work", () => {
    const candidates = [
      {
        key: "leaf",
        minutes: 25,
        priority: 10,
        dependencies: ["base"],
        available: true,
      },
      {
        key: "base",
        minutes: 25,
        priority: 1,
        dependencies: [],
        available: true,
      },
      {
        key: "withdrawn",
        minutes: 15,
        priority: 3,
        dependencies: [],
        available: false,
      },
      {
        key: "blocked",
        minutes: 15,
        priority: 9,
        dependencies: ["withdrawn"],
        available: true,
      },
    ];
    const existing = [
      {
        key: "locked",
        minutes: 20,
        priority: 5,
        dependencies: [],
        available: true,
        day: "2026-12-15",
        fixed: true,
        complete: false,
      },
      {
        key: "completed",
        minutes: 15,
        priority: 5,
        dependencies: [],
        available: true,
        day: "2026-12-14",
        fixed: false,
        complete: true,
      },
    ];
    const result = schedule(calendar, candidates, existing, "2026-12-14");
    expect(result.tasks.map(({ key, day }) => [key, day])).toEqual([
      ["completed", "2026-12-14"],
      ["locked", "2026-12-15"],
      ["base", "2026-12-16"],
      ["leaf", "2026-12-16"],
    ]);
    expect(result.overload).toContain("2026-12-14");
    expect(result.unassigned).toContainEqual({
      key: "withdrawn",
      reason: "availability",
    });
    expect(result.unassigned).toContainEqual({
      key: "blocked",
      reason: "prerequisite",
    });
    expect(milestones(calendar.start, "2030-12-14", 1, 7).at(-1)).toEqual({
      level: 7,
      day: "2030-12-14",
    });
  });
  it("persists tasks and rejects another tab's stale edit with a scoped backup round trip", async () => {
    const shared = memoryStore();
    const engine = await Progress.open(shared),
      other = await Progress.open(shared);
    const plan = await engine.planning.plan({
      title: "Local plan",
      goalType: "level",
      context,
      currentLevel: 1,
      targetLevel: 8,
      importance: 2,
      calendar,
      diagnostics: [],
    });
    const taskInput = {
      title: "Manual task",
      source: "manual-1",
      activity: "custom" as const,
      scheduled: "2026-12-15",
      minutes: 30,
      priority: 2,
      prerequisites: [],
      locked: true,
    };
    const task = await engine.planning.task(plan.id, taskInput, 0);
    const done = await engine.planning.task(
      plan.id,
      taskInput,
      task.revision,
      task.id,
      true,
    );
    expect(done.completion).toBeTruthy();
    await expect(
      other.planning.task(plan.id, taskInput, task.revision, task.id),
    ).rejects.toBeInstanceOf(Conflict);
    const current = await engine.get(plan.id);
    await engine.planning.schedule(plan.id, current!.revision, [
      { ...taskInput, scheduled: "2026-12-25" },
    ]);
    expect(await engine.get(task.id)).toEqual(done);
    const checked = await inspectBackup(
      new Blob([
        await exportBackup(
          engine,
          new Set(["study-plan", "study-task", "plan-event"]),
        ),
      ]),
    );
    const restored = await Progress.open(memoryStore());
    await restored.importRows(checked.records, false);
    expect(await restored.get(task.id)).toEqual(done);
    await restored.remove({ id: plan.id });
    expect(await restored.get(task.id)).toBeUndefined();
  });
  it("restores choice order and response, resolves submission races and keeps a local score", async () => {
    const shared = memoryStore();
    const db = await Progress.open(shared),
      other = await Progress.open(shared);
    const item = entry("question:sealed-1");
    const exam = await db.planning.start(
      {
        title: "Sitting",
        blueprint: blueprint(1),
        entries: [item],
        release: release.id,
        context,
      },
      at,
    );
    const response = { kind: "choice" as const, ids: ["b"] };
    const saved = await db.planning.update(
      exam.sessionId,
      exam.revision,
      { choices: ["b", "a"], response, saveResponse: true },
      at + 10,
    );
    expect(await other.get(examId(exam.sessionId))).toMatchObject({
      entries: [{ choiceOrder: ["b", "a"], response }],
    });
    const submissions = await Promise.allSettled([
      db.planning.update(
        exam.sessionId,
        saved.revision,
        { submit: true },
        at + 60_000,
      ),
      other.planning.update(
        exam.sessionId,
        saved.revision,
        { submit: true },
        at + 60_000,
      ),
    ]);
    const accepted = submissions.filter(
      (result) => result.status === "fulfilled",
    );
    const rejected = submissions.filter(
      (result) => result.status === "rejected",
    );
    expect(accepted).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]!.reason).toBeInstanceOf(Conflict);
    const submitted = accepted[0]!.value;
    expect(submitted).toMatchObject({
      phase: "sealed",
      reason: "expired",
      submitted: at + 60_000,
    });
    await expect(
      other.planning.update(
        exam.sessionId,
        saved.revision,
        { submit: true },
        at + 60_000,
      ),
    ).rejects.toBeInstanceOf(Conflict);
    await db.evaluation({
      event: {
        id: crypto.randomUUID(),
        version: 1,
        sessionId: exam.sessionId,
        at: new Date(at + 60_001).toISOString(),
        response,
        result: {
          question: item.key,
          evaluator: { id: "dev08-grading", version: 1 },
          status: "INCORRECT",
          reason: "test",
          assisted: false,
          score: { earned: 0, maximum: 1 },
        },
      },
      ordinal: 0,
      context,
      assessment: "exam",
      assessmentVersion: 1,
      hint: false,
      explanationViewed: false,
    });
    const result = await db.planning.result(exam.sessionId, submitted.revision);
    expect(result.attempts).toEqual([attemptId(exam.sessionId, 0)]);
    expect(await db.get(examId(exam.sessionId))).toMatchObject({
      phase: "finished",
    });
    const learning = await inspectBackup(
      new Blob([await exportBackup(db, new Set(["attempt", "evaluation"]))]),
    );
    expect(
      learning.records.some(
        (row) =>
          row.kind === "exam-session" ||
          row.kind === "attempt" ||
          row.kind === "evaluation",
      ),
    ).toBe(false);
    const checked = await inspectBackup(
      new Blob([await exportBackup(db, new Set(["exam-result"]))]),
    );
    const restored = await Progress.open(memoryStore());
    await restored.importRows(checked.records, false);
    expect(await restored.get(examResultId(exam.sessionId))).toEqual(result);
    await restored.remove({ id: attemptId(exam.sessionId, 0) });
    expect(await restored.get(examResultId(exam.sessionId))).toBeUndefined();
    expect(await restored.get(examId(exam.sessionId))).toMatchObject({
      entries: [{ excluded: true }],
      reason: "unavailable",
    });
  });
  it("handles time drift, sleep and pause with bounded remaining time", () => {
    const clock = { at, elapsed: 0, paused: false };
    expect(advance(clock, at - 1000, 500).elapsed).toBe(500);
    expect(advance(clock, at + 45_000, 400).elapsed).toBe(45_000);
    expect(remaining(advance(clock, at + 70_000, 700), 60_000)).toBe(0);
    expect(advance({ ...clock, paused: true }, at + 7000, 7000).elapsed).toBe(
      0,
    );
    expect(remaining(clock, 0)).toBeUndefined();
  });
});
