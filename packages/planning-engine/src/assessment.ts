import type {
  Facets,
  AssessmentPolicyScope,
  Prompt,
  QuestionRow,
  ReplayKey,
  Rule,
  Selection,
} from "../../assessment-engine/src/contracts.ts";
import type { ContentKey } from "../../content-schema/src/model.ts";
import { generate, prepareRule } from "../../assessment-engine/src/generate.ts";
import { matches } from "../../assessment-engine/src/session.ts";
import { seeded, shuffle } from "../../assessment-engine/src/random.ts";

export const purposes = [
  "diagnostic",
  "concept",
  "unit",
  "course",
  "comprehensive",
  "review",
  "mock",
] as const;
export const limit = 200;
export type Target = Pick<
  Selection,
  | "discipline"
  | "course"
  | "unit"
  | "level"
  | "difficulty"
  | "type"
  | "country"
  | "subdivision"
  | "curriculum"
  | "exam"
> & {
  concept?: string;
  objective?: string;
  prerequisite?: string;
  curriculumRevision?: number;
  examRevision?: number;
};
export type Blueprint = {
  id: string;
  revision: 1;
  purpose: (typeof purposes)[number];
  count: number;
  mode: Selection["mode"];
  seed: number;
  order: boolean;
  choices: boolean;
  target: Target;
  sections: {
    id: string;
    count: number;
    points: number;
    penalty: number;
    minutes?: number;
    target: Target;
  }[];
  time: {
    minutes: number;
    extra: number;
    pause: boolean;
    back: boolean;
    expiration: "submit" | "end";
  };
  tools: ("scratch" | "calculator")[];
  disclosure: "after-submit" | "protected";
  unseen: boolean;
  excludeMistakes: boolean;
};
export type Picked = {
  key: ContentKey;
  identity: string;
  signature: string;
  section: string;
  replay?: ReplayKey;
  stimulus?: ContentKey;
  policy?: ContentKey;
  difficulty: Facets["difficulty"];
  points: number;
  penalty: number;
};
function eligible(facets: Facets, target: Target) {
  if (!target.country && facets.scope.kind !== "international") return false;
  if (
    target.country &&
    (facets.scope.kind === "subdivision"
      ? facets.scope.subdivision
      : undefined) !== target.subdivision
  )
    return false;
  return (
    (!target.curriculumRevision ||
      facets.curricula.some(
        (key) =>
          key.id === target.curriculum &&
          key.revision === target.curriculumRevision,
      )) &&
    (!target.examRevision ||
      facets.exams.some(
        (key) => key.id === target.exam && key.revision === target.examRevision,
      )) &&
    matches(facets, {
      ...target,
      mode: "mixed",
      count: 1,
      seed: 0,
      shuffle: false,
    }) &&
    (
      [
        ["concept", "concepts"],
        ["objective", "objectives"],
        ["prerequisite", "prerequisites"],
      ] as const
    ).every(
      ([key, field]) =>
        !target[key] || facets[field]?.some(({ id }) => id === target[key]),
    )
  );
}
const subject = (value: { key: ContentKey }) => value.key.id;

function policyScope(policy: AssessmentPolicyScope, target: Target) {
  const { scope } = policy;
  return (
    (scope.kind === "international" ? undefined : scope.country) ===
      target.country &&
    (scope.kind === "subdivision" ? scope.subdivision : undefined) ===
      target.subdivision &&
    policy.curriculum?.id === target.curriculum &&
    policy.exam?.id === target.exam &&
    (!target.curriculumRevision ||
      policy.curriculum?.revision === target.curriculumRevision) &&
    (!target.examRevision || policy.exam?.revision === target.examRevision)
  );
}

export async function compose(
  blueprint: Blueprint,
  questions: QuestionRow[],
  rules: Rule[],
  history: { seen: ReadonlySet<string>; mistakes: ReadonlySet<string> } = {
    seen: new Set(),
    mistakes: new Set(),
  },
) {
  if (blueprint.disclosure === "protected")
    throw new Error(
      "Protected assessments require a separate release authority",
    );
  if (
    !Number.isInteger(blueprint.count) ||
    blueprint.count < 1 ||
    blueprint.count > limit ||
    blueprint.sections.reduce((sum, section) => sum + section.count, 0) !==
      blueprint.count
  )
    throw new Error("Invalid blueprint size");
  const random = seeded(blueprint.seed);
  const used = new Set<string>(),
    fixedIds = new Set<string>(),
    ruleIds = new Set<string>();
  const picked: Picked[] = [];
  const shortages: { section: string; available: number; requested: number }[] =
    [];
  const variants = new Map<string, Awaited<ReturnType<typeof prepareRule>>>();
  const preferred = <T extends { key: ContentKey }>(
    data: T[],
    salt: number,
  ) => {
    const sorted = [...data].sort((a, b) =>
      subject(a).localeCompare(subject(b), "en"),
    );
    const ordered = blueprint.order ? shuffle(sorted, salt) : sorted;
    return blueprint.unseen
      ? ordered.sort(
          (a, b) =>
            Number(history.seen.has(subject(a))) -
            Number(history.seen.has(subject(b))),
        )
      : ordered;
  };
  for (const section of blueprint.sections) {
    const before = picked.length;
    const target = { ...blueprint.target, ...section.target };
    const allowed = (item: { key: ContentKey; facets: Facets }) =>
      eligible(item.facets, target) &&
      (!blueprint.excludeMistakes || !history.mistakes.has(item.key.id));
    const score = {
      section: section.id,
      points: section.points,
      penalty: section.penalty,
    };
    if (blueprint.mode !== "generated") {
      const fixed = questions.flatMap((row) => {
        const policy = row.assessmentPolicies?.find((item) =>
          policyScope(item, target),
        );
        const facets = policy
          ? {
              ...row.facets,
              scope: policy.scope,
              curricula: policy.curriculum ? [policy.curriculum] : [],
              exams: policy.exam ? [policy.exam] : [],
            }
          : row.facets;
        if (row.assessmentPolicies?.length && !policy) return [];
        return allowed({ key: row.key, facets })
          ? [{ ...row, policy: policy?.key }]
          : [];
      });
      for (const row of preferred(fixed, random(0, 0xffffffff))) {
        if (picked.length - before >= section.count) break;
        if (used.has(row.signature) || fixedIds.has(row.key.id)) continue;
        used.add(row.signature);
        fixedIds.add(row.key.id);
        picked.push({
          ...score,
          key: row.key,
          signature: row.signature,
          identity: row.key.id,
          stimulus: row.stimulus,
          policy: row.policy,
          difficulty: row.facets.difficulty,
        });
      }
    }
    if (blueprint.mode !== "fixed") {
      const candidates = preferred(
        rules.filter(allowed),
        random(0, 0xffffffff),
      );
      for (
        let tries = 0;
        tries < Math.min(section.count * 24, 4800) &&
        picked.length - before < section.count &&
        candidates.length;
        tries++
      ) {
        const rule = candidates[tries % candidates.length]!;
        if (blueprint.purpose === "diagnostic" && ruleIds.has(rule.key.id))
          continue;
        try {
          const config = variants.get(rule.key.id) ?? (await prepareRule(rule));
          variants.set(rule.key.id, config);
          const item = await generate(rule, random(0, 0xffffffff), config);
          if (used.has(item.signature)) continue;
          used.add(item.signature);
          ruleIds.add(rule.key.id);
          picked.push({
            ...score,
            key: rule.key,
            identity: rule.key.id,
            signature: item.signature,
            replay: item.replay,
            difficulty: rule.facets.difficulty,
          });
        } catch {
          continue;
        }
      }
    }
    const available = picked.length - before;
    if (available < section.count)
      shortages.push({
        section: section.id,
        available,
        requested: section.count,
      });
  }
  return { picked, shortages };
}

export function orderedChoices(prompt: Prompt, seed: number, enabled: boolean) {
  const keys = prompt.choices?.map(({ id }) => id) ?? [];
  return enabled ? shuffle(keys, seed) : keys;
}

export type Observation = {
  state: string;
  score?: { earned: number; maximum: number };
  assisted?: boolean;
  identity: string;
  difficulty: Picked["difficulty"];
};
const difficulties = ["introductory", "standard", "advanced"] as const;
export function nextDiagnostic<
  T extends Pick<Picked, "identity" | "difficulty">,
>(remaining: readonly T[], previous: readonly Observation[]) {
  const seen = new Set(previous.map(({ identity }) => identity));
  const prior = previous.at(-1);
  const step = prior ? Math.max(0, difficulties.indexOf(prior.difficulty)) : 1;
  const direction =
    !prior || prior.assisted
      ? 0
      : prior.state === "CORRECT"
        ? 1
        : ["INCORRECT", "PARTIALLY_CORRECT"].includes(prior.state)
          ? -1
          : 0;
  const desired = Math.max(0, Math.min(2, step + direction));
  return remaining
    .filter(({ identity }) => !seen.has(identity))
    .sort(
      (a, b) =>
        Math.abs(difficulties.indexOf(a.difficulty) - desired) -
        Math.abs(difficulties.indexOf(b.difficulty) - desired),
    )[0];
}

export function assessEvidence(previous: readonly Observation[]) {
  const rows = new Map<string, Observation>();
  for (const observation of previous)
    if (
      !observation.assisted &&
      observation.score &&
      observation.state !== "UNANSWERED"
    )
      rows.set(observation.identity, observation);
  const independent = rows.size;
  const correct = [...rows.values()].filter(
    ({ state }) => state === "CORRECT",
  ).length;
  return {
    independent,
    correct,
    status:
      independent === 0
        ? "unavailable"
        : independent < 3
          ? "insufficient"
          : independent < 8
            ? "limited"
            : "sufficient",
    recommended:
      independent < 3
        ? undefined
        : correct / independent < 0.6
          ? "introductory"
          : correct / independent >= 0.85
            ? "advanced"
            : "standard",
  };
}

export function resultScore(
  result: { status: string; score?: { earned: number; maximum: number } },
  picked: Pick<Picked, "points" | "penalty">,
) {
  if (result.status === "UNANSWERED")
    return { earned: 0, maximum: picked.points };
  if (!result.score) return undefined;
  const earned =
    result.status === "INCORRECT"
      ? -picked.penalty
      : (result.score.earned / result.score.maximum) * picked.points;
  return { earned, maximum: picked.points };
}
