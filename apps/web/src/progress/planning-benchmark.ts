import {
  assessEvidence,
  compose,
  nextDiagnostic,
  type Blueprint,
} from "../../../../packages/planning-engine/src/assessment.ts";
import {
  milestones,
  schedule,
  type Calendar,
} from "../../../../packages/planning-engine/src/calendar.ts";
import {
  exportBackup,
  inspectBackup,
} from "../../../../packages/progress-engine/src/backup.ts";
import {
  stamp,
  type Row,
} from "../../../../packages/progress-engine/src/model.ts";
import { examId } from "../../../../packages/progress-engine/src/planning.ts";
import { Progress } from "../../../../packages/progress-engine/src/progress.ts";
import { indexedStore } from "../../../../packages/progress-engine/src/store.ts";
import { initialSchedule } from "../../../../packages/review-engine/src/scheduler.ts";
import { examBank, makeEvent } from "./exam-bank.ts";

declare global {
  interface Window {
    runPlanningBenchmark: (size: number) => Promise<Record<string, unknown>>;
  }
}

const base = Date.parse("2026-06-01T12:00:00Z");
const context = { discipline: "discipline:01" };
const format = (group: number, index: number) =>
  "c4bdfe06-42c7-480a-80bf-" +
  (group * 1_000_000 + index).toString(16).padStart(12, "0");
const calendar: Calendar = {
  start: "2026-06-01",
  target: "2026-06-07",
  weekday: [0, 120, 120, 120, 120, 120, 0],
  dailyMaximum: 120,
  weeklyMaximum: 600,
  exceptions: [{ day: "2026-06-03", minutes: 0 }],
  rest: 10,
  window: "any",
};

window.runPlanningBenchmark = async (size) => {
  if (![1000, 10000, 100000].includes(size))
    throw new Error("Unknown benchmark size");
  const db = await Progress.open(
    await indexedStore("planning-bench-" + crypto.randomUUID()),
  );
  const measurements: Record<string, unknown> = { size };
  async function measure<T>(name: string, run: () => T | Promise<T>) {
    const start = performance.now(),
      result = await run();
    measurements[name + "Ms"] =
      Math.round((performance.now() - start) * 100) / 100;
    return result;
  }
  try {
    await measure("legacyInsert", async () => {
      for (let offset = 0; offset < size; offset += 500) {
        const batch: Row[] = Array.from(
          { length: Math.min(500, size - offset) },
          (_, i) => {
            const index = offset + i,
              at = base + index;
            if (index % 10 === 0)
              return {
                ...stamp(context, at, "UTC"),
                id: format(1, index),
                kind: "review-card" as const,
                front: "Synthetic front " + index,
                back: "Synthetic back",
                form: "recall" as const,
                created: at,
                control: "active" as const,
                important: false,
                tags: [],
                decks: [],
                schedule: initialSchedule(at),
              };
            return {
              ...stamp(context, at, "UTC"),
              id: format(2, index),
              kind: "note" as const,
              title: "Synthetic note " + index,
              body: "Legacy local user record fixture",
              tags: [],
              created: at,
            };
          },
        );
        await db.importRows(batch, false);
      }
    });
    const page = await measure("indexedRecent", () =>
      db.query({ kind: "note", scope: "discipline=discipline:01", limit: 25 }),
    );
    const queue = await measure("reviewQueue", () =>
      db.review.count(Date.now(), "discipline=discipline:01"),
    );
    if (page.records.length !== 25 || queue !== size / 10)
      throw new Error(
        "Legacy record measurements returned inconsistent results",
      );
    if (size !== 100000) {
      const backup = await measure("backup", () => exportBackup(db));
      measurements.backupBytes = new Blob([backup]).size;
      const copy = await Progress.open(
        await indexedStore("planning-restore-" + crypto.randomUUID()),
      );
      try {
        const checked = await measure("inspect", () =>
          inspectBackup(new Blob([backup])),
        );
        await measure("restore", () => copy.importRows(checked.records, true));
      } finally {
        copy.store.close();
      }
    }
    const tasks = Array.from({ length: 250 }, (_, i) => ({
      key: "synthetic-" + i,
      minutes: 20,
      available: true,
      priority: i % 10,
      dependencies: [],
    }));
    const ranges = [
      ["week", "2026-06-07"],
      ["month", "2026-07-01"],
      ["year", "2027-06-01"],
      ["years", "2030-06-01"],
    ] as const;
    for (const [name, target] of ranges)
      await measure(name, () => ({
        agenda: schedule({ ...calendar, target }, tasks, [], calendar.start),
        path: milestones(calendar.start, target, 0, 9),
      }));
    const owner = await db.planning.plan({
      title: "Synthetic benchmark plan",
      goalType: "level",
      context,
      currentLevel: 0,
      targetLevel: 9,
      calendar,
      importance: 2,
      diagnostics: [],
    });
    await measure("add250Tasks", () =>
      db.planning.schedule(
        owner.id,
        owner.revision,
        tasks.map((item) => ({
          title: item.key,
          source: item.key,
          minutes: item.minutes,
          priority: item.priority,
          prerequisites: [],
          scheduled: calendar.start,
          activity: "custom",
          locked: false,
        })),
      ),
    );
    await measure("reschedule", () =>
      schedule(
        calendar,
        tasks,
        [{ ...tasks[0]!, fixed: true, complete: false, day: calendar.start }],
        calendar.start,
      ),
    );
    let bankStages: Record<string, number> = {};
    const studyBank = examBank((stage, ms) => {
      bankStages[stage] = (bankStages[stage] ?? 0) + ms;
    });
    for (const count of [20, 50, 100]) {
      const blueprint: Blueprint = {
        id: "benchmark",
        revision: 1,
        purpose: "mock",
        count,
        mode: "mixed",
        seed: 314,
        order: true,
        choices: true,
        target: {},
        sections: [{ id: "main", count, points: 1, penalty: 0, target: {} }],
        time: {
          minutes: 90,
          extra: 0,
          pause: false,
          back: true,
          expiration: "submit",
        },
        tools: [],
        disclosure: "after-submit",
        unseen: false,
        excludeMistakes: false,
      };
      const input = await measure("index" + count, () =>
        studyBank.candidates(blueprint),
      );
      measurements["indexStages" + count] = Object.fromEntries(
        Object.entries(bankStages).map(([stage, ms]) => [
          stage,
          Number(ms.toFixed(2)),
        ]),
      );
      bankStages = {};
      const selection = await measure("compose" + count, () =>
        compose(blueprint, input.fixed, input.rules),
      );
      if (selection.picked.length !== count)
        throw new Error("Benchmark selection was short");
      if (count !== 100) continue;
      await measure("diagnosticChoice", () =>
        nextDiagnostic(selection.picked, []),
      );
      const exam = await measure("save100", () =>
        db.planning.start(
          {
            title: "Synthetic 100",
            context: {},
            blueprint,
            release: input.catalog.release,
            entries: selection.picked.map((row) => ({
              ...row,
              choiceOrder: [],
              marked: false,
              opened: false,
            })),
          },
          base,
        ),
      );
      const sealed = await measure("seal100", () =>
        db.planning.update(
          exam.sessionId,
          exam.revision,
          { submit: true },
          base + 10 * 60_000,
        ),
      );
      const restored = await measure("restore100", () =>
        db.get(examId(exam.sessionId)),
      );
      if (restored?.kind !== "exam-session" || restored.entries.length !== 100)
        throw new Error("Benchmark restore failed");
      const outcomes = await measure("grade100", async () => {
        const evidence = [];
        for (const [ordinal, entry] of sealed.entries.entries()) {
          const graded = await studyBank.grade(sealed, entry);
          evidence.push({
            state: graded.result.status,
            score: graded.result.score,
            identity: entry.identity,
            difficulty: entry.difficulty,
          });
          await db.evaluation({
            event: makeEvent(sealed, entry, graded.result),
            ordinal,
            context: graded.context,
            assessment: "exam",
            assessmentVersion: 1,
            hint: false,
            explanationViewed: false,
          });
        }
        return evidence;
      });
      await measure("aggregate100", () =>
        db.planning.result(sealed.sessionId, sealed.revision),
      );
      await measure("recommend", () => assessEvidence(outcomes));
      measurements.unavailable = outcomes.filter(
        (row) => row.state === "UNAVAILABLE",
      ).length;
    }
    measurements.originBytes = (await navigator.storage.estimate()).usage;
    return measurements;
  } finally {
    db.store.close();
  }
};
