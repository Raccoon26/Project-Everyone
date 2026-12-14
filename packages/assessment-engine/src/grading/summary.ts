import type { EvaluationStatus, GradingResult } from "./evaluate.ts";

export function summarize(results: GradingResult[]) {
  const counts: Partial<Record<EvaluationStatus, number>> = {};
  let earned = 0,
    maximum = 0,
    scoreCount = 0,
    policyMaximum = 0,
    policiesKnown = 0;
  for (const result of results) {
    counts[result.status] = (counts[result.status] ?? 0) + 1;
    if (result.policyMaximum !== undefined) {
      policyMaximum += result.policyMaximum;
      policiesKnown++;
    }
    if (!result.score || result.assisted) continue;
    earned += result.score.earned;
    maximum += result.score.maximum;
    scoreCount++;
  }
  return {
    counts,
    earned,
    maximum,
    scoreCount,
    policyMaximum: policiesKnown === results.length ? policyMaximum : undefined,
    complete: scoreCount === results.length && results.length > 0,
  };
}
