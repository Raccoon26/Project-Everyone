import { identity, type ContentKey } from "../../content-schema/src/model.ts";
import {
  assessEvidence,
  type Observation,
} from "../../planning-engine/src/assessment.ts";
import type { RecordOf, Row } from "../../progress-engine/src/model.ts";
import type { GraphContext, GraphNode } from "./graph.ts";
import type { Evidence } from "./path.ts";

type Attempt = RecordOf<"attempt">;
const recordedScope = (row: Row, context: GraphContext) =>
  (!row.context.country || row.context.country === context.country) &&
  (!row.context.subdivision ||
    row.context.subdivision === context.subdivision) &&
  (!row.context.curriculum ||
    Boolean(
      context.curriculum &&
      identity(row.context.curriculum) === identity(context.curriculum),
    ));

export function learningEvidence(
  rows: readonly Row[],
  context: GraphContext,
  now: number,
  reported: readonly ContentKey[] = [],
) {
  const known = new Set(reported.map(identity));
  const readings = new Map<string, RecordOf<"reading">>();
  const completionRevisions = new Map<string, number>();
  const review = new Map<string, RecordOf<"review-item">>();
  const attempts = new Map<string, Attempt[]>();
  const generated = new Map<string, number>();
  const due = new Map<string, number>();
  const assessments = new Map<string, RecordOf<"exam-result">>();

  for (const row of rows) {
    if (!recordedScope(row, context)) continue;
    if (row.kind === "reading") {
      readings.set(identity(row.content), row);
      if (row.completed)
        completionRevisions.set(
          row.content.id,
          Math.max(completionRevisions.get(row.content.id) ?? 0, row.completed),
        );
    }
    if (row.kind === "review-item") review.set(row.sourceAttempt, row);
    if (row.kind === "exam-result") assessments.set(row.sessionId, row);
  }
  for (const row of rows) {
    if (row.kind !== "attempt" || !recordedScope(row, context)) continue;
    const recorded = row.context.unit ? [row.context.unit] : [];
    const keys = new Set(
      [...recorded, ...(row.result.concepts ?? [])].map(identity),
    );
    for (const id of keys) {
      const item = review.get(row.id);
      if (item && item.schedule.dueAt <= now && item.control === "active")
        due.set(id, (due.get(id) ?? 0) + 1);
      if (row.result.replay || row.review?.mode === "variant") {
        generated.set(id, (generated.get(id) ?? 0) + 1);
        continue;
      }
      const list = attempts.get(id) ?? [];
      list.push(row);
      attempts.set(id, list);
    }
  }
  return (key: ContentKey & Pick<GraphNode, "impact">): Evidence => {
    const id = identity(key);
    const rows = attempts.get(id) ?? [];
    const reported = known.has(id);
    const reading = readings.get(id);
    const latest = new Map<string, Attempt>();
    for (const row of rows) {
      if (
        row.hint ||
        row.result.assisted ||
        row.review?.mode === "same" ||
        (row.assessment === "diagnostic" && !assessments.has(row.sessionId)) ||
        !row.result.score ||
        row.result.status === "UNANSWERED"
      )
        continue;
      const previous = latest.get(row.content.id);
      if (!previous || row.at > previous.at) latest.set(row.content.id, row);
    }
    const observations = [...latest.values()].map((row): Observation => ({
      identity: row.content.id,
      state: row.result.status,
      difficulty: row.context.difficulty ?? "standard",
      score: row.result.score,
    }));
    const measured = assessEvidence(observations);
    const errors = observations.filter(
      (item) =>
        !item.assisted &&
        (item.state === "INCORRECT" || item.state === "PARTIALLY_CORRECT"),
    ).length;
    const reviewCount = due.get(id) ?? 0;
    const attemptsSeen = rows.length + (generated.get(id) ?? 0);
    const previous = completionRevisions.get(key.id);
    const revised =
      key.impact &&
      key.impact !== "none" &&
      previous !== undefined &&
      previous < key.revision &&
      measured.independent < 8 &&
      reading?.completed !== key.revision;
    return {
      reported,
      observations: measured.independent,
      errors,
      due: reviewCount,
      state:
        errors >= 2 || revised
          ? "relearn"
          : reviewCount > 0
            ? "review"
            : measured.status === "sufficient" &&
                measured.correct / measured.independent >= 0.85
              ? "supported"
              : attemptsSeen > 0
                ? "insufficient"
                : reading?.completed === key.revision
                  ? "complete"
                  : reading
                    ? "learning"
                    : "unobserved",
    };
  };
}
