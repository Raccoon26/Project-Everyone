import type {
  Option,
  Prompt,
} from "../packages/assessment-engine/src/contracts.ts";
import {
  compare,
  validateModel,
  type ModelAnswer,
} from "../packages/assessment-engine/src/grading/evaluators.ts";
import type { Feedback } from "../packages/assessment-engine/src/grading/evaluate.ts";
import type { GradingPolicy } from "../packages/content-schema/src/grading.ts";
import {
  identity,
  type ContentRecord,
} from "../packages/content-schema/src/model.ts";
import { normalizeLabel } from "../packages/content-schema/src/questions.ts";

// New translations supply the author's independent answer as comma-separated
// IDs. Display the translated actions, never the internal IDs, to the learner.
export function localizedOrderAnswer(
  options: Option[],
  correct: string[],
  sequence: string,
) {
  const labels = new Map(options.map(({ id, text }) => [id, text]));
  if (
    labels.size !== 4 ||
    correct.length !== 4 ||
    new Set(correct).size !== 4 ||
    correct.some((id) => !labels.has(id)) ||
    sequence !== correct.join(",")
  )
    throw new Error("Expected the exact ordered IDs for the translated answer");
  return correct.map((id) => labels.get(id)!).join(" → ");
}

function* permutations(ids: string[]): Generator<string[]> {
  if (!ids.length) {
    yield [];
    return;
  }
  for (const id of ids)
    for (const rest of permutations(ids.filter((value) => value !== id)))
      yield [id, ...rest];
}

// Only the four-step exact contract is supported here. IDs on the question
// describe the original slots. A session may display them in a different order.
export function checkOrderGrading(
  prompt: Prompt,
  model: ModelAnswer,
  { rule, maximum }: Pick<GradingPolicy, "rule" | "maximum">,
  displayOrder?: string[],
) {
  const choices = prompt.choices ?? [];
  const ids = choices.map(({ id }) => id);
  const order = displayOrder ?? ids;
  const correct = model.choices;
  if (
    prompt.type !== "order" ||
    rule.kind !== "cells" ||
    rule.method !== "exact" ||
    !Number.isSafeInteger(maximum) ||
    maximum <= 0 ||
    ids.length !== 4 ||
    new Set(ids).size !== 4 ||
    new Set(choices.map(({ text }) => normalizeLabel(text))).size !== 4 ||
    choices.some(({ text }) => !text.trim()) ||
    order.length !== 4 ||
    new Set(order).size !== 4 ||
    order.some((id) => !ids.includes(id)) ||
    !Array.isArray(correct) ||
    correct.length !== 4 ||
    ids.some(
      (id, i) =>
        rule.slots[i]?.id !== id || model.cells?.[id]?.[0] !== correct[i],
    )
  )
    throw new Error(
      "Expected four original slots and matching ordered answer cells",
    );
  validateModel(prompt, model, rule);
  let checked = 0;
  let passed = 0;
  for (const sequence of permutations(ids)) {
    const values = Object.fromEntries(order.map((id, i) => [id, sequence[i]!]));
    const result = compare(
      prompt,
      { kind: "cells", values },
      model,
      rule,
      maximum,
      order,
    );
    const expected = sequence.every((id, i) => id === correct[i]);
    if (!("earned" in result) || result.earned !== (expected ? maximum : 0))
      throw new Error("Exact order grading mismatch " + identity(prompt.key));
    checked++;
    if (result.earned === maximum) passed++;
  }
  if (checked !== 24 || passed !== 1)
    throw new Error("Exactly one permutation must earn full credit");
  return checked;
}

// The bank uses the original score model even when the separate displayed
// answer and explanation have translations. Verify the exact linked revision.
export function checkOrderFeedback(
  prompt: Prompt,
  feedback: Feedback,
  model: ModelAnswer,
  records: Pick<ContentRecord, "kind" | "links" | "locale" | "data">[],
) {
  if (
    prompt.locale !== feedback.locale ||
    identity(prompt.key) !== identity(feedback.question)
  )
    throw new Error("Order feedback language or question revision mismatch");
  if (!prompt.translation) {
    if (feedback.content.answer !== model.response)
      throw new Error("Source order answer and explanation disagree");
    return;
  }
  const translations = records.filter(
    (record) =>
      record.kind === "translation" &&
      record.locale === prompt.locale &&
      record.links.some(
        (link) =>
          link.role === "original" &&
          identity(link.target) === identity(feedback.answer),
      ),
  );
  if (
    !feedback.translation ||
    translations.length !== 1 ||
    translations[0]!.data.body !== feedback.content.answer
  )
    throw new Error("Missing or inconsistent localized order answer");
}
