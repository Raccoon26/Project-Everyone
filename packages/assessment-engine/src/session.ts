import type {
  Entry,
  EvaluationRequest,
  Facets,
  Prompt,
  QuestionRow,
  Response,
  Rule,
  Selection,
  Session,
} from "./contracts.ts";
import { keyText } from "./contracts.ts";
import { generate, prepareRule } from "./generate.ts";
import { seeded, shuffle } from "./random.ts";

export const maxSessionSize = 20;
export const maxAnswerLength = 4000;
const includes = (values: { id: string }[], id?: string) =>
  id === undefined || values.some((value) => value.id === id);

export function matches(
  facets: Facets,
  selection: Selection,
  translations: string[] = [],
) {
  const { country, subdivision, locale } = selection;
  const scope = facets.scope;
  return (
    (!selection.discipline ||
      facets.disciplines.includes(selection.discipline)) &&
    includes(facets.topics, selection.topic) &&
    includes(facets.courses, selection.course) &&
    includes(facets.units, selection.unit) &&
    includes(facets.curricula, selection.curriculum) &&
    includes(facets.exams, selection.exam) &&
    (!country ||
      (scope.kind !== "international" && scope.country === country)) &&
    (!subdivision ||
      (scope.kind === "subdivision" && scope.subdivision === subdivision)) &&
    (!locale || facets.locale === locale || translations.includes(locale)) &&
    (selection.level === undefined || facets.level === selection.level) &&
    (!selection.difficulty || facets.difficulty === selection.difficulty) &&
    (!selection.type || facets.type === selection.type)
  );
}

type Item =
  | { kind: "fixed"; row: QuestionRow }
  | {
      kind: "generated";
      prompt: Prompt;
      replay: NonNullable<Entry["replay"]>;
    };
export async function selectQuestions(
  rows: QuestionRow[],
  rules: Rule[],
  selection: Selection,
) {
  const { count, seed, mode, shuffle: randomOrder } = selection;
  if (
    !Number.isInteger(count) ||
    count < 1 ||
    count > maxSessionSize ||
    !["fixed", "generated", "mixed"].includes(mode)
  )
    throw new Error("Invalid session options");
  const random = seeded(seed);
  const fixed =
    mode === "generated"
      ? []
      : rows.filter(({ facets, translations }) =>
          matches(facets, selection, translations),
        );
  const pool = randomOrder ? shuffle(fixed, seed) : fixed;
  const results: Item[] = [];
  const seenIds = new Set<string>();
  const seenQuestions = new Set<string>();
  const eligible =
    mode === "fixed"
      ? []
      : rules.filter(({ facets }) => matches(facets, selection));
  const configs = new Map<Rule, Awaited<ReturnType<typeof prepareRule>>>();
  const failed = new Set<Rule>();
  const maxAttempts = count * 8;
  let fixedPosition = 0;
  let attempts = 0;
  let rejected = 0;
  while (results.length < count) {
    const generationTurn =
      eligible.length &&
      attempts < maxAttempts &&
      (fixedPosition === pool.length ||
        (mode === "mixed" && results.length % 2 === 1));
    if (generationTurn) {
      const rule = eligible[attempts % eligible.length]!;
      attempts++;
      if (failed.has(rule)) continue;
      try {
        if (!configs.has(rule)) configs.set(rule, await prepareRule(rule));
        const instance = await generate(
          rule,
          random(0, 0xffffffff),
          configs.get(rule),
        );
        if (seenQuestions.has(instance.signature)) {
          rejected++;
          continue;
        }
        seenQuestions.add(instance.signature);
        results.push({
          kind: "generated",
          prompt: instance.prompt,
          replay: instance.replay,
        });
      } catch {
        failed.add(rule);
        rejected++;
      }
      continue;
    }
    const row = pool[fixedPosition++];
    if (!row) break;
    if (seenIds.has(row.key.id) || seenQuestions.has(row.signature)) continue;
    seenIds.add(row.key.id);
    seenQuestions.add(row.signature);
    results.push({ kind: "fixed", row });
  }
  return {
    results,
    attempts,
    rejected,
    availableFixed: new Set(fixed.map(({ key }) => key.id)).size,
  };
}

export function startSession(
  selection: Selection,
  prompts: { prompt: Prompt; replay?: Entry["replay"] }[],
): Session {
  if (prompts.length < 1 || prompts.length > maxSessionSize)
    throw new Error("Invalid session size");
  const random = seeded(selection.seed);
  return {
    id: crypto.randomUUID(),
    version: 1,
    state: "active",
    selection: { ...selection },
    entries: prompts.map(({ prompt, replay }) => {
      const ids = prompt.choices?.map(({ id }) => id) ?? [];
      return {
        key: { ...prompt.key },
        translation: prompt.translation ? { ...prompt.translation } : undefined,
        grading: prompt.grading ? { ...prompt.grading } : undefined,
        replay: replay ? { ...replay, rule: { ...replay.rule } } : undefined,
        choiceOrder: selection.shuffle
          ? shuffle(ids, random(0, 0xffffffff))
          : ids,
        responseState: "unanswered",
      };
    }),
  };
}

export function storeResponse(
  session: Session,
  position: number,
  prompt: Prompt,
  response: Response,
) {
  const entry = session.entries[position];
  if (
    session.state !== "active" ||
    !entry ||
    keyText(entry.key) !== keyText(prompt.key)
  )
    throw new Error("Answer session mismatch");
  let complete: boolean;
  if (response.kind === "text") {
    if (
      prompt.choices ||
      prompt.fields ||
      response.value.length > maxAnswerLength
    )
      throw new Error("Invalid text response");
    complete = Boolean(response.value.trim());
  } else if (response.kind === "choice") {
    const ids = new Set(response.ids);
    if (
      !prompt.choices ||
      ids.size !== response.ids.length ||
      response.ids.some((id) => !entry.choiceOrder.includes(id)) ||
      (prompt.type !== "multiple" && response.ids.length > 1)
    )
      throw new Error("Invalid choice response");
    complete = ids.size > 0;
  } else {
    const order = prompt.type === "order";
    const keys = order
      ? entry.choiceOrder
      : (prompt.fields ?? []).map(({ id }) => id);
    const values = Object.entries(response.values);
    if (
      (!order && !prompt.fields) ||
      values.length > keys.length ||
      values.some(
        ([key, value]) =>
          !keys.includes(key) ||
          value.length > maxAnswerLength ||
          (order && value !== "" && !entry.choiceOrder.includes(value)) ||
          (prompt.categories &&
            value !== "" &&
            !prompt.categories.some(({ id }) => id === value)),
      )
    )
      throw new Error("Invalid structured response");
    const filled = values
      .filter(([, value]) => value.trim())
      .map(([, value]) => value);
    complete =
      filled.length === keys.length &&
      (!["order", "match"].includes(prompt.type) ||
        new Set(filled).size === filled.length);
    if (!complete && filled.length) {
      entry.response = structuredClone(response);
      entry.responseState = "partial";
      return entry.responseState;
    }
  }
  entry.response = complete ? structuredClone(response) : undefined;
  entry.responseState = complete ? "answered" : "unanswered";
  return entry.responseState;
}

export function evaluationRequest(
  session: Session,
  position: number,
  scope: Facets["scope"],
): EvaluationRequest | undefined {
  const entry = session.entries[position];
  if (
    session.state !== "submitted" ||
    !entry?.response ||
    entry.responseState !== "answered"
  )
    return undefined;
  return {
    sessionId: session.id,
    assessmentVersion: session.version,
    question: { ...entry.key },
    response: structuredClone(entry.response),
    choiceOrder: [...entry.choiceOrder],
    replay: entry.replay,
    policy: entry.grading,
    scope,
  };
}
