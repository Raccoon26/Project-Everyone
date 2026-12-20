import type {
  Facets,
  Prompt,
  Session,
} from "../../../../packages/assessment-engine/src/contracts.ts";
import type { GradingResult } from "../../../../packages/assessment-engine/src/grading/evaluate.ts";
import type { ContentKey } from "../../../../packages/content-schema/src/model.ts";
import { diagnostic } from "../beta/diagnostics.ts";
import { Conflict } from "../../../../packages/progress-engine/src/progress.ts";
import {
  stamp,
  type Context,
  type RecordOf,
} from "../../../../packages/progress-engine/src/model.ts";
import {
  changed,
  currentContext,
  localProgress,
  notice,
  temporaryBackup,
  watchActivity,
} from "./local.ts";
import type { ProgressMessages } from "./labels.ts";

type Draft = RecordOf<"draft">;
export type StudyState = {
  hints: Draft["hints"];
  revealed: number[];
  policies: [number, ContentKey][];
};
export function practiceContext(
  facets: Facets | undefined,
  session: Session,
  prompt?: Prompt,
): Context {
  const pick = (records: ContentKey[] | undefined, id?: string) =>
    records?.find((record) => record.id === id) ?? records?.[0];
  return currentContext({
    discipline: session.selection.discipline ?? facets?.disciplines[0],
    topic: pick(facets?.topics, session.selection.topic),
    course: pick(facets?.courses, session.selection.course),
    unit: pick(facets?.units, session.selection.unit),
    curriculum: pick(facets?.curricula, session.selection.curriculum),
    exam: pick(facets?.exams, session.selection.exam),
    level: facets?.level ?? session.selection.level,
    difficulty: facets?.difficulty,
    country:
      facets?.scope.kind !== "international"
        ? facets?.scope.country
        : undefined,
    subdivision:
      facets?.scope.kind === "subdivision"
        ? facets.scope.subdivision
        : undefined,
    questionType: prompt?.type ?? facets?.type,
    explanation: prompt?.locale,
    translation: prompt?.translation,
    target: prompt?.targetLocale,
    support: prompt?.supportLocale,
  });
}

export function practiceProgress(
  status: HTMLElement,
  labels: ProgressMessages,
  release: string,
) {
  let pending: ReturnType<typeof setTimeout> | undefined;
  const versions = new Map<string, number>();
  let queue: Promise<unknown> = Promise.resolve();
  let reporting = 0;
  let elapsed: number[] = [];
  let timer: ReturnType<typeof watchActivity> | undefined;
  const open = () => localProgress();
  temporaryBackup(status, labels);
  function started() {
    notice(status, labels, "pgSaving");
    return ++reporting;
  }
  async function report<T>(
    ticket: number,
    work: (engine: Awaited<ReturnType<typeof open>>) => Promise<T>,
  ) {
    try {
      const engine = await open();
      const result = await work(engine);
      if (ticket === reporting)
        notice(
          status,
          labels,
          engine.store.persistent ? "pgSaved" : "pgTemporary",
        );
      changed();
      return result;
    } catch (error) {
      if (error instanceof DOMException && error.name === "QuotaExceededError")
        diagnostic("storage", "quota");
      else if (!(error instanceof Conflict))
        diagnostic("storage", "unavailable");
      if (ticket === reporting)
        notice(
          status,
          labels,
          error instanceof Conflict ? "pgConflict" : "pgFailure",
        );
      throw error;
    }
  }
  function tracking(
    session: Session,
    context: () => Context,
    position: () => number,
    restored?: Draft,
  ) {
    timer?.close();
    elapsed = restored?.elapsed ?? Array(session.entries.length).fill(0);
    const timerId = crypto.randomUUID();
    timer = watchActivity(timerId, context, {
      content: () => session.entries[position()]?.key,
      elapsed: (ms) => {
        const index = position();
        elapsed[index] = Math.min(86_400_000, (elapsed[index] ?? 0) + ms);
      },
      error: () => notice(status, labels, "pgFailure"),
    });
    if (restored) versions.set(restored.id, restored.revision);
  }
  function draft(
    session: Session,
    context: Context,
    page: number,
    index: number,
    visited: Set<number>,
    study: StudyState,
    immediate = false,
  ) {
    globalThis.clearTimeout(pending);
    const ticket = started();
    const before = structuredClone(session);
    const snapshot: Draft = {
      ...stamp(context),
      id: "d:" + session.id,
      kind: "draft",
      content: session.entries[index]?.key,
      sessionId: session.id,
      release,
      page,
      index,
      visited: [...visited],
      hints: study.hints,
      revealed: study.revealed,
      policies: study.policies,
      elapsed: [...elapsed],
      active: session.state === "active",
      session: before,
    };
    function commit() {
      queue = queue
        .then(async () => {
          const updated = await report(ticket, (engine) =>
            engine.saveDraft(snapshot, versions.get(snapshot.id) ?? 0),
          );
          versions.set(snapshot.id, updated.revision);
        })
        .catch(() => undefined);
    }
    if (immediate) commit();
    else pending = globalThis.setTimeout(commit, 280);
  }
  async function find(id?: string) {
    const engine = await open();
    const row = id
      ? await engine.get("d:" + id)
      : (
          await engine.query({
            kind: "draft",
            limit: 1,
            filter: (row) =>
              row.kind === "draft" && row.active && row.release === release,
          })
        ).records[0];
    return row?.kind === "draft" && row.active && row.release === release
      ? row
      : undefined;
  }
  function evaluation(
    session: Session,
    ordinal: number,
    result: GradingResult,
    context: Context,
    study: StudyState,
    metadata?: { concepts?: ContentKey[]; misconceptionTags?: string[] },
  ) {
    const ticket = started();
    const captured = structuredClone(session);
    captured.state = "submitted";
    const recorded = {
      ...result,
      replay: captured.entries[ordinal]?.replay ?? result.replay,
    };
    return (queue = queue
      .then(async () => {
        const { evaluationEvent } =
          await import("../../../../packages/assessment-engine/src/grading/evaluate.ts");
        const event = evaluationEvent(captured, ordinal, recorded);
        await report(ticket, (engine) =>
          engine.evaluation({
            event,
            ordinal,
            context,
            assessmentVersion: captured.version,
            hint: study.hints.some(
              ([index, count]) => index === ordinal && count > 0,
            ),
            explanationViewed: study.revealed.includes(ordinal),
            milliseconds: elapsed[ordinal],
            review: captured.review?.[ordinal],
            concepts: metadata?.concepts,
            misconceptionTags: metadata?.misconceptionTags,
          }),
        );
      })
      .then(
        () => true,
        () => false,
      ));
  }
  function stop() {
    timer?.close();
    timer = undefined;
  }
  globalThis.addEventListener("pagehide", stop);
  return { tracking, draft, find, evaluation, stop, started };
}
