import {
  rows,
  stamp,
  attemptId,
  type Context,
  type RecordOf,
  type Row,
} from "./model.ts";
import {
  Conflict,
  type Store,
  type Transaction,
  type OrderKey,
} from "./store.ts";
import {
  advance,
  minuteMs,
  remaining,
} from "../../planning-engine/src/clock.ts";
import {
  assessEvidence,
  type Observation,
} from "../../planning-engine/src/assessment.ts";

type Plan = RecordOf<"study-plan">;
type Task = RecordOf<"study-task">;
type LearningPath = RecordOf<"learning-path">;
type PathInput = Pick<
  LearningPath,
  | "context"
  | "goal"
  | "release"
  | "algorithm"
  | "alternative"
  | "steps"
  | "reported"
  | "hidden"
>;
type PlanLink = {
  target?: { id: string; revision: number };
  settings: PlanInput;
  tasks: TaskInput[];
};
type Exam = RecordOf<"exam-session">;
type Outcome = RecordOf<"exam-result">;
type Attempt = RecordOf<"attempt">;
type Write = <T>(work: (tx: Transaction) => Promise<T>) => Promise<T>;
type PlanInput = Pick<
  Plan,
  | "title"
  | "goalType"
  | "goal"
  | "currentLevel"
  | "targetLevel"
  | "importance"
  | "calendar"
  | "context"
  | "release"
  | "diagnostics"
>;
type TaskInput = Pick<
  Task,
  | "title"
  | "source"
  | "activity"
  | "scheduled"
  | "minutes"
  | "priority"
  | "prerequisites"
  | "locked"
  | "content"
  | "pending"
  | "sequence"
>;
type Draft = Exam["entries"][number];

export const examId = (session: string) => "exam:" + session;
export const examResultId = (session: string) => "er:" + session;
export const planLink = (id: string) => "plan=" + id;
export const examDuration = (row: Exam) =>
  row.blueprint.time.minutes
    ? (row.blueprint.time.minutes + row.blueprint.time.extra) * minuteMs
    : 0;
export function examEntries(row: Exam) {
  return row.blueprint.purpose === "diagnostic"
    ? row.entries.filter(({ opened }) => opened)
    : row.entries;
}

function changed<T extends Row["kind"]>(kind: T, value: unknown) {
  const row = rows.parse(value);
  if (row.kind !== kind) throw new Error("Unexpected planning record");
  return row as RecordOf<T>;
}
function timeLeft(row: Exam, now: number, delta: number) {
  const clock = advance(row.clock, now, delta);
  const section = row.blueprint.sections.find(
    ({ id }) => id === row.entries[row.position]!.section,
  );
  const left = remaining(clock, examDuration(row));
  const sectionLeft =
    section?.minutes === undefined
      ? undefined
      : Math.max(
          0,
          section.minutes * minuteMs - (clock.elapsed - row.sectionStart),
        );
  return { clock, left, sectionLeft };
}
export { timeLeft };

function seal(
  row: Exam,
  now: number,
  clock: Exam["clock"],
  reason: NonNullable<Exam["reason"]>,
) {
  return {
    ...row,
    phase: "sealed" as const,
    clock,
    submitted: Math.max(row.started, now),
    reason,
  };
}
export function planningRecords(store: Store, write: Write) {
  async function expected(tx: Transaction, id: string, revision: number) {
    const row = await tx.get(id);
    if ((row?.revision ?? 0) !== revision || (await tx.get("t:" + id)))
      throw new Conflict("Another tab changed this record");
    return row;
  }
  async function event(
    tx: Transaction,
    plan: Plan,
    reason: RecordOf<"plan-event">["reason"],
    id = crypto.randomUUID(),
    task?: string,
  ) {
    await tx.put(
      changed("plan-event", {
        ...stamp(plan.context, plan.at, plan.zone),
        kind: "plan-event",
        id,
        plan: plan.id,
        previous: plan.revision - 1,
        resulting: plan.revision,
        reason,
        task,
      }),
    );
  }
  async function examChange(
    session: string,
    revision: number,
    work: (row: Exam) => Exam | undefined,
    now = Date.now(),
  ) {
    return write(async (tx) => {
      const row = await expected(tx, examId(session), revision);
      if (row?.kind !== "exam-session")
        throw new Conflict("Assessment was removed");
      const next = work(row);
      if (!next) return row;
      const result = changed("exam-session", {
        ...next,
        ...stamp(row.context, Math.max(row.at, now), row.zone, revision + 1),
      });
      await tx.put(result);
      return result;
    });
  }
  return {
    pathway(
      input: PathInput,
      id = "kp:" + crypto.randomUUID(),
      revision = 0,
      link?: PlanLink,
    ) {
      return write(async (tx) => {
        const old = await expected(tx, id, revision);
        if (old && old.kind !== "learning-path")
          throw new Conflict("Invalid learning path identifier");
        let connected = old?.plan;
        const now = Date.now();
        if (link) {
          if (
            !link.tasks.length ||
            link.tasks.length > 1000 ||
            new Set(link.tasks.map(({ source }) => source)).size !==
              link.tasks.length
          )
            throw new Error("Invalid learning path task selection");
          const planId = link.target?.id ?? crypto.randomUUID();
          const previous = await expected(
            tx,
            planId,
            link.target?.revision ?? 0,
          );
          if (previous && previous.kind !== "study-plan")
            throw new Conflict("Invalid plan identifier");
          const plan = changed("study-plan", {
            ...(previous ?? link.settings),
            ...stamp(
              previous?.context ?? link.settings.context,
              now,
              previous?.zone,
              (previous?.revision ?? 0) + 1,
            ),
            id: planId,
            kind: "study-plan",
            policyVersion: 1,
          });
          const existing = new Set<string>();
          let after: OrderKey | undefined;
          do {
            const page = await tx.query({
              kind: "study-task",
              scope: planLink(planId),
              limit: 500,
              ascending: true,
              after,
            });
            for (const task of page.records)
              if (task.kind === "study-task") existing.add(task.source);
            after = page.next;
          } while (after);
          await tx.put(plan);
          await event(tx, plan, previous ? "reschedule" : "create");
          for (const task of link.tasks) {
            if (existing.has(task.source)) continue;
            await tx.put(
              changed("study-task", {
                ...task,
                ...stamp(plan.context, now, plan.zone),
                id: crypto.randomUUID(),
                kind: "study-task",
                plan: planId,
              }),
            );
          }
          connected = planId;
        }
        if (old) {
          await tx.put(
            changed("learning-path-revision", {
              ...old,
              id: id + ":" + old.revision,
              kind: "learning-path-revision",
              path: id,
              version: old.revision,
            }),
          );
        }
        const result = changed("learning-path", {
          ...input,
          ...stamp(input.context, now, old?.zone, revision + 1),
          id,
          kind: "learning-path",
          content: input.goal,
          plan: connected,
        });
        await tx.put(result);
        return result;
      });
    },
    tasks(plan: string, after?: OrderKey) {
      return store.transaction(false, (tx) =>
        tx.query({
          kind: "study-task",
          scope: planLink(plan),
          limit: 250,
          after,
          ascending: true,
        }),
      );
    },
    level(context: Context, level: number, revision: number) {
      return write(async (tx) => {
        const id = "level:" + context.discipline;
        await expected(tx, id, revision);
        const row = changed("diagnostic-level", {
          ...stamp(context, Date.now(), undefined, revision + 1),
          kind: "diagnostic-level",
          id,
          level,
        });
        await tx.put(row);
        return row;
      });
    },
    plan(input: PlanInput, id: string = crypto.randomUUID(), revision = 0) {
      return write(async (tx) => {
        const previous = await expected(tx, id, revision);
        if (previous && previous.kind !== "study-plan")
          throw new Conflict("Invalid plan identifier");
        const row = changed("study-plan", {
          ...stamp(input.context, Date.now(), previous?.zone, revision + 1),
          ...input,
          kind: "study-plan",
          id,
          policyVersion: 1,
        });
        await tx.put(row);
        await event(tx, row, previous ? "settings" : "create");
        return row;
      });
    },
    schedule(
      plan: string,
      revision: number,
      tasks: TaskInput[],
      pending: string[] = [],
    ) {
      if (
        tasks.length + pending.length > 1250 ||
        new Set([...tasks.map(({ source }) => source), ...pending]).size !==
          tasks.length + pending.length
      )
        throw new Error("Invalid task selection");
      return write(async (tx) => {
        const old = await expected(tx, plan, revision);
        if (old?.kind !== "study-plan") throw new Conflict("Plan was removed");
        const existing = new Map<string, Task>();
        let after: OrderKey | undefined;
        do {
          const batch = await tx.query({
            kind: "study-task",
            scope: planLink(plan),
            limit: 500,
            ascending: true,
            after,
          });
          for (const row of batch.records)
            if (row.kind === "study-task") existing.set(row.source, row);
          after = batch.next;
        } while (after);
        const now = Date.now();
        const saved = [];
        for (const input of tasks) {
          const previous = existing.get(input.source);
          if (previous?.locked || previous?.completion) continue;
          const row = changed("study-task", {
            ...stamp(old.context, now, old.zone, (previous?.revision ?? 0) + 1),
            ...input,
            kind: "study-task",
            plan,
            id: previous?.id ?? crypto.randomUUID(),
          });
          await tx.put(row);
          saved.push(row);
        }
        for (const source of pending) {
          const oldTask = existing.get(source);
          if (
            !oldTask ||
            oldTask.locked ||
            oldTask.completion ||
            oldTask.pending
          )
            continue;
          await tx.put({
            ...oldTask,
            ...stamp(oldTask.context, now, oldTask.zone, oldTask.revision + 1),
            pending: true,
          });
        }
        const updated = {
          ...old,
          ...stamp(old.context, now, old.zone, revision + 1),
        };
        await tx.put(updated);
        await event(tx, updated, "reschedule");
        return { plan: updated, tasks: saved };
      });
    },
    task(
      plan: string,
      input: TaskInput,
      revision: number,
      id?: string,
      complete = false,
    ) {
      const taskId = id ?? crypto.randomUUID();
      return write(async (tx) => {
        const owner = await tx.get(plan);
        const old = await expected(tx, taskId, revision);
        if (
          owner?.kind !== "study-plan" ||
          (old && (old.kind !== "study-task" || old.plan !== plan))
        )
          throw new Conflict("Plan was removed");
        if (old?.kind === "study-task" && old.completion) return old;
        const completion = complete ? crypto.randomUUID() : undefined;
        const now = Date.now();
        const row = changed("study-task", {
          ...stamp(owner.context, now, owner.zone, revision + 1),
          ...input,
          kind: "study-task",
          id: taskId,
          plan,
          completion,
        });
        const updated = {
          ...owner,
          ...stamp(owner.context, now, owner.zone, owner.revision + 1),
        };
        await tx.put(row);
        await tx.put(updated);
        await event(
          tx,
          updated,
          complete ? "completion" : "task",
          completion,
          row.id,
        );
        return row;
      });
    },
    start(
      input: Pick<
        Exam,
        "title" | "blueprint" | "entries" | "release" | "context"
      >,
      now = Date.now(),
      sessionId = crypto.randomUUID(),
    ) {
      return write(async (tx) => {
        await expected(tx, examId(sessionId), 0);
        const row = changed("exam-session", {
          ...stamp(input.context, now),
          ...input,
          kind: "exam-session",
          id: examId(sessionId),
          sessionId,
          position: 0,
          started: now,
          clock: { at: now, elapsed: 0, paused: false },
          sectionStart: 0,
          phase: "active",
        });
        await tx.put(row);
        return row;
      });
    },
    update(
      session: string,
      revision: number,
      input: {
        position?: number;
        response?: Draft["response"];
        saveResponse?: boolean;
        mark?: boolean;
        choices?: string[];
        translation?: Draft["translation"];
        observed?: Draft["observed"];
        next?: number;
        pause?: boolean;
        submit?: boolean;
        stop?: boolean;
      },
      now = Date.now(),
      delta = 0,
    ) {
      return examChange(
        session,
        revision,
        (row) => {
          if (row.phase !== "active") return undefined;
          const { clock, left, sectionLeft } = timeLeft(row, now, delta);
          let position = row.position,
            sectionStart = row.sectionStart;
          const old = row.entries[position]!;
          const entries = row.entries.slice();
          if (input.stop) return seal(row, now, clock, "unavailable");
          if (left === 0) return seal(row, now, clock, "expired");
          if (sectionLeft === 0) {
            const next = entries.findIndex(
              (item, index) => index > position && item.section !== old.section,
            );
            return next < 0
              ? seal(row, now, clock, "expired")
              : { ...row, position: next, sectionStart: clock.elapsed, clock };
          }
          if (input.pause !== undefined && row.blueprint.time.pause)
            clock.paused = input.pause;
          if (clock.paused && row.clock.paused && !input.submit)
            return { ...row, clock };
          let entry = old;
          if (input.saveResponse && !old.observed)
            entry = { ...entry, response: input.response };
          if (input.choices && !old.opened)
            entry = {
              ...entry,
              choiceOrder: input.choices,
              translation: input.translation,
              opened: true,
            };
          if (input.mark !== undefined)
            entry = { ...entry, marked: input.mark };
          if (
            input.observed &&
            row.blueprint.purpose === "diagnostic" &&
            old.opened &&
            !old.observed
          )
            entry = { ...entry, observed: input.observed };
          entries[position] = entry;
          if (
            input.next !== undefined &&
            entry.observed &&
            row.blueprint.purpose === "diagnostic"
          ) {
            const next = entries[input.next];
            if (
              !next ||
              next.opened ||
              input.next <= position ||
              !entries[position + 1]
            )
              throw new Conflict("The diagnostic queue changed");
            [entries[position + 1], entries[input.next]] = [
              next,
              entries[position + 1]!,
            ];
            position++;
          } else if (
            input.position !== undefined &&
            row.blueprint.purpose !== "diagnostic"
          ) {
            const target = entries[input.position];
            const populated = new Set(entries.map(({ section }) => section));
            const sections = row.blueprint.sections.filter(({ id }) =>
              populated.has(id),
            );
            const currentSection = sections.findIndex(
              ({ id }) => id === entry.section,
            );
            const targetSection = sections.findIndex(
              ({ id }) => id === target?.section,
            );
            if (
              !target ||
              (!row.blueprint.time.back && input.position < position) ||
              (sections.some(({ minutes }) => minutes !== undefined) &&
                (targetSection < currentSection ||
                  targetSection > currentSection + 1))
            )
              throw new Conflict("This question is outside the allowed stage");
            position = input.position;
          }
          if (entries[position]!.section !== entry.section)
            sectionStart = clock.elapsed;
          const updated = { ...row, entries, clock, position, sectionStart };
          return input.submit ? seal(updated, now, clock, "manual") : updated;
        },
        now,
      );
    },
    result(session: string, revision: number) {
      return write(async (tx) => {
        const row = await expected(tx, examId(session), revision);
        if (
          row?.kind !== "exam-session" ||
          row.phase === "active" ||
          row.reason === "unavailable" ||
          (row.reason === "expired" &&
            row.blueprint.time.expiration === "end") ||
          row.submitted === undefined
        )
          throw new Conflict("Submit this session first");
        const attempts: string[] = [];
        const observations: Observation[] = [];
        const examined = examEntries(row);
        for (const item of examined) {
          if (item.excluded) continue;
          const attempt = await tx.get(
            attemptId(session, row.entries.indexOf(item)),
          );
          if (attempt?.kind !== "attempt")
            throw new Conflict("Assessment grading is incomplete");
          attempts.push(attempt.id);
          observations.push({
            state: attempt.result.status,
            score: attempt.result.score,
            assisted: attempt.result.assisted,
            identity: item.identity,
            difficulty: item.difficulty,
          });
        }
        const old = await tx.get(examResultId(session));
        const now = Date.now();
        const evidence = assessEvidence(observations);
        const outcome = changed("exam-result", {
          ...stamp(row.context, now, row.zone, (old?.revision ?? 0) + 1),
          kind: "exam-result",
          id: examResultId(session),
          title: row.title,
          sessionId: session,
          submitted: row.submitted,
          duration: row.clock.elapsed,
          attempts,
          evidence: evidence.status,
          recommended: evidence.recommended,
        });
        await tx.put(outcome);
        await tx.put({
          ...row,
          ...stamp(row.context, now, row.zone, row.revision + 1),
          phase: "finished",
        });
        return outcome;
      });
    },
  };
}
export type { Plan, Task, Exam, Outcome, Attempt, Draft, TaskInput };
