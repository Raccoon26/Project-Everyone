import type {
  Facets,
  QuestionRow,
} from "../../assessment-engine/src/contracts.ts";
import type { ContentKey } from "../../content-schema/src/model.ts";
import type { Context, RecordOf } from "../../progress-engine/src/model.ts";

const rank = ["introductory", "standard", "advanced"] as const;
const shares = (left: ContentKey[] = [], right: ContentKey[] = []) =>
  left.some(({ id, revision }) =>
    right.some((key) => key.id === id && key.revision === revision),
  );

export function compatible(facets: Facets, focus: Context, worldwide = false) {
  const scope = facets.scope;
  if (scope.kind === "international") {
    if (focus.country && !worldwide) return false;
  } else if (
    scope.country !== focus.country ||
    (scope.kind === "subdivision" ? scope.subdivision : undefined) !==
      focus.subdivision
  )
    return false;
  return (["curriculum", "exam"] as const).every((name) => {
    const options = name === "curriculum" ? facets.curricula : facets.exams;
    return focus[name] ? shares(options, [focus[name]]) : options.length === 0;
  });
}

export function recommend(
  source: { facets: Facets; key: ContentKey; signature?: string },
  candidates: QuestionRow[],
  focus: Context,
  attempted: ReadonlySet<string>,
  difficulty?: Context["difficulty"],
  worldwide = false,
) {
  return candidates
    .flatMap((row) => {
      if (
        row.key.id === source.key.id ||
        row.signature === source.signature ||
        !compatible(row.facets, focus, worldwide)
      )
        return [];
      const { facets } = row,
        origin = source.facets;
      const linked = [
        [shares(origin.objectives, facets.objectives), 12],
        [shares(origin.concepts, facets.concepts), 9],
        [shares(origin.units, facets.units), 6],
        [shares(origin.prerequisites, facets.concepts), 4],
        [shares(origin.topics, facets.topics), 3],
      ] as const;
      const relevance = linked.reduce(
        (value, [Match, weight]) => value + (Match ? weight : 0),
        0,
      );
      if (!relevance) return [];
      const adjustment =
        Number(origin.type === facets.type) -
        Math.abs(origin.level - facets.level) -
        Math.abs(
          rank.indexOf(difficulty ?? origin.difficulty) -
            rank.indexOf(facets.difficulty),
        );
      return [
        {
          row,
          relevance: relevance + adjustment,
          unseen: !attempted.has(row.key.id),
        },
      ];
    })
    .sort(
      (a, b) =>
        b.relevance - a.relevance ||
        Number(b.unseen) - Number(a.unseen) ||
        a.row.key.id.localeCompare(b.row.key.id),
    )
    .filter(
      ({ row }, index, matches) =>
        matches.findIndex((item) => item.row.signature === row.signature) ===
        index,
    );
}

export function evidence(attempts: RecordOf<"attempt">[]) {
  const independent = new Map<string, RecordOf<"attempt">>();
  let assisted = 0,
    repeated = 0,
    partial = 0,
    original = 0,
    fresh = 0,
    same = 0;
  let earned = 0,
    maximum = 0,
    correct = 0;
  const errors = new Map<string, number>();
  for (const attempt of attempts) {
    const { status, score, assisted: used, replay } = attempt.result;
    const identity = replay?.rule.id ?? attempt.content.id;
    if (!score || status === "UNANSWERED") continue;
    if (used || attempt.hint || attempt.explanationViewed) {
      assisted++;
      continue;
    }
    if (status === "INCORRECT")
      errors.set(identity, (errors.get(identity) ?? 0) + 1);
    if (attempt.review?.mode === "related") fresh++;
    else if (attempt.review) {
      same++;
      continue;
    } else original++;
    if (independent.has(identity)) {
      repeated++;
      continue;
    }
    independent.set(identity, attempt);
    if (status === "CORRECT") correct++;
    if (status === "PARTIALLY_CORRECT") partial++;
    earned += score.earned;
    maximum += score.maximum;
  }
  const count = independent.size;
  const accuracy = count ? correct / count : undefined;
  return {
    count,
    observations: attempts.length,
    accuracy,
    partial,
    assisted,
    repeated,
    fresh,
    same,
    original,
    score: maximum ? earned / maximum : undefined,
    correct,
    lastObserved: attempts[0]?.at,
    repeatedErrors: [...errors.values()].filter((value) => value > 1).length,
    status:
      count < 3
        ? "insufficient"
        : (accuracy ?? 0) < 0.6
          ? "needs-practice"
          : "observed",
    difficulty:
      count < 3
        ? "standard"
        : (accuracy ?? 0) < 0.6
          ? "introductory"
          : (accuracy ?? 0) >= 0.85
            ? "advanced"
            : "standard",
  } as const;
}
