import { sameRevision, type Row } from "./model.ts";
import { examId } from "./planning.ts";
import { isReviewItem, validReviewEvent } from "./review.ts";

type ReadRow = (id: string) => Promise<Row | undefined>;

export async function checkBackupLinks(
  row: Row,
  get: ReadRow,
  equal: (a: unknown, b: unknown) => boolean,
) {
  if (row.kind === "evaluation" && row.prior) {
    const prior = await get(row.prior);
    if (
      prior?.kind !== "evaluation" ||
      prior.attempt !== row.attempt ||
      prior.sessionId !== row.sessionId ||
      prior.id === row.id ||
      prior.at > row.at
    )
      throw new Error("Invalid prior evaluation");
  }
  if (row.kind === "attempt") {
    const latest = await get(row.resultId);
    if (
      latest?.kind !== "evaluation" ||
      latest.attempt !== row.id ||
      latest.sessionId !== row.sessionId ||
      !sameRevision(latest.content, row.content)
    )
      throw new Error("Invalid latest evaluation");
    if (row.assessment) {
      const session = await get(examId(row.sessionId));
      const item =
        session?.kind === "exam-session" && session.entries[row.ordinal];
      if (
        !item ||
        session?.kind !== "exam-session" ||
        session.phase === "active" ||
        item.excluded ||
        !sameRevision(item.key, row.content) ||
        (item.policy &&
          row.result.policy &&
          !sameRevision(item.policy, row.result.policy)) ||
        !equal(item.response, row.response) ||
        !equal(item.replay, row.result.replay)
      )
        throw new Error("Invalid assessment attempt");
    }
  } else if (row.kind === "exam-result") {
    const session = await get(examId(row.sessionId));
    if (session?.kind !== "exam-session" || session.phase === "active")
      throw new Error("Missing assessment submission");
    for (const id of row.attempts) {
      const attempt = await get(id);
      if (
        attempt?.kind !== "attempt" ||
        attempt.sessionId !== row.sessionId ||
        !attempt.assessment
      )
        throw new Error("Invalid report linkage");
    }
  } else if (row.kind === "review-item") {
    const source = await get(row.sourceAttempt);
    if (
      source?.kind !== "attempt" ||
      source.resultId !== row.sourceEvaluation ||
      !sameRevision(source.content, row.content)
    )
      throw new Error("Invalid review source");
  } else if (row.kind === "review-card") {
    for (const id of row.decks)
      if ((await get(id))?.kind !== "review-deck")
        throw new Error("Missing card deck");
  } else if (row.kind === "review-event") {
    const item = await get(row.item);
    if (
      !isReviewItem(item) ||
      !validReviewEvent(row) ||
      (row.outcome.kind === "self") !== (item.kind === "review-card")
    )
      throw new Error("Invalid review event");
    if (row.outcome.kind === "objective") {
      const source = await get(row.outcome.attempt);
      const evaluation = await get(row.outcome.evaluation);
      if (
        source?.kind !== "attempt" ||
        evaluation?.kind !== "evaluation" ||
        evaluation.attempt !== source.id ||
        source.review?.item !== row.item ||
        source.review.mode !== row.outcome.mode ||
        evaluation.result.status !== row.outcome.status
      )
        throw new Error("Invalid review evaluation reference");
    }
  } else if (row.kind === "study-task" || row.kind === "plan-event") {
    if ((await get(row.plan))?.kind !== "study-plan")
      throw new Error("Missing study plan");
  } else if (row.kind === "learning-path-revision") {
    if ((await get(row.path))?.kind !== "learning-path")
      throw new Error("Missing learning path");
  }
}
