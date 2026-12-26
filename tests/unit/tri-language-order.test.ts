import { describe, expect, it } from "vitest";
import type { Prompt } from "../../packages/assessment-engine/src/contracts.ts";
import type { Feedback } from "../../packages/assessment-engine/src/grading/evaluate.ts";
import type { ModelAnswer } from "../../packages/assessment-engine/src/grading/evaluators.ts";
import type { GradingRule } from "../../packages/content-schema/src/grading.ts";
import {
  checkOrderFeedback,
  checkOrderGrading,
  localizedOrderAnswer,
} from "../../tools/tri-language-order.ts";

// Synthetic duration labels, deliberately unrelated to the private manuscripts.
const ids = ["oak", "pine", "elm", "ash"];
const model: ModelAnswer = {
  response: "하루 → 이틀 → 사흘 → 나흘",
  choices: ["pine", "ash", "oak", "elm"],
  cells: { oak: ["pine"], pine: ["ash"], elm: ["oak"], ash: ["elm"] },
};
const rule: Extract<GradingRule, { kind: "cells" }> = {
  kind: "cells",
  method: "exact",
  penalty: 0,
  slots: ids.map((id) => ({ id, match: "id", points: 1 })),
};
const policy = { maximum: 7, rule };
const key = { id: "question:test-duration", revision: 3 };
const examples = [
  {
    locale: "ko",
    labels: ["사흘", "하루", "나흘", "이틀"],
    answer: model.response,
  },
  {
    locale: "ja",
    labels: ["三日間", "一日間", "四日間", "二日間"],
    answer: "一日間 → 二日間 → 三日間 → 四日間",
  },
  {
    locale: "en",
    labels: ["three days", "one day", "four days", "two days"],
    answer: "one day → two days → three days → four days",
  },
];
function sample({ locale, labels }: (typeof examples)[number]): Prompt {
  return {
    type: "order",
    key,
    locale,
    ...(locale === "ko"
      ? {}
      : { translation: { id: "translation:test-" + locale, revision: 2 } }),
    title: "test",
    prompt: "test",
    choices: ids.map((id, i) => ({ id, text: labels[i]! })),
  };
}
describe("private four-step order completions", () => {
  it.each(examples)(
    "preserves $locale labels and scores all 24 responses in both display orders",
    (example) => {
      const prompt = sample(example);
      const before = structuredClone(prompt);
      expect(
        localizedOrderAnswer(
          prompt.choices!,
          model.choices!,
          "pine,ash,oak,elm",
        ),
      ).toBe(example.answer);
      expect(checkOrderGrading(prompt, model, policy)).toBe(24);
      expect(checkOrderGrading(prompt, model, policy, [...ids].reverse())).toBe(
        24,
      );
      expect(prompt).toEqual(before);
    },
  );
  it("rejects reordered, duplicate and incomplete keys", () => {
    const prompt = sample(examples[0]!);
    for (const sequence of [
      "pine,oak,ash,elm",
      "pine,ash,oak,oak",
      "pine,ash,oak",
    ])
      expect(() =>
        localizedOrderAnswer(prompt.choices!, model.choices!, sequence),
      ).toThrow();
    for (const broken of [
      { ...model, choices: [...model.choices!].reverse() },
      { ...model, cells: { ...model.cells, oak: ["ash"] } },
      { ...model, cells: { ...model.cells, oak: ["pine", "ash"] } },
      { ...model, cells: undefined },
      { ...model, choices: undefined },
    ])
      expect(() => checkOrderGrading(prompt, broken, policy)).toThrow();
  });
  it("rejects shuffled source slots, ambiguous labels and unsupported scoring", () => {
    const prompt = sample(examples[1]!);
    const options = prompt.choices!;
    for (const choices of [
      [...options].reverse(),
      options.slice(1),
      options.map((option) => ({ ...option, text: "同じ" })),
    ])
      expect(() =>
        checkOrderGrading({ ...prompt, choices }, model, policy),
      ).toThrow();
    expect(() =>
      checkOrderGrading(prompt, model, {
        ...policy,
        rule: { ...rule, method: "weighted" },
      }),
    ).toThrow();
    expect(() =>
      checkOrderGrading(prompt, model, {
        ...policy,
        rule: { ...rule, slots: [...rule.slots].reverse() },
      }),
    ).toThrow();
    expect(() =>
      checkOrderGrading({ ...prompt, type: "match" }, model, policy),
    ).toThrow();
    expect(() =>
      checkOrderGrading(prompt, model, policy, [...ids].fill("oak")),
    ).toThrow();
  });
  it("checks exact answer translations while preserving an existing short answer", () => {
    const prompt = sample(examples[2]!);
    const answer = { id: "answer:test-duration", revision: 4 };
    const body = "One, two, three, then four days.";
    const feedback: Feedback = {
      question: key,
      answer,
      explanation: { id: "answer-explanation:test-duration", revision: 4 },
      translation: { id: "translation:test-solution-en", revision: 1 },
      locale: "en",
      content: {
        answer: body,
        keyIdea: "Compare durations.",
        steps: ["Start with the shortest duration."],
      },
    };
    const variant = {
      kind: "translation" as const,
      locale: "en",
      links: [{ role: "original", target: answer }],
      data: { body },
    };
    expect(() =>
      checkOrderFeedback(prompt, feedback, model, [variant]),
    ).not.toThrow();
    for (const records of [
      [],
      [variant, variant],
      [{ ...variant, locale: "ja" }],
      [{ ...variant, data: { body: "Another answer" } }],
      [
        {
          ...variant,
          links: [{ role: "original", target: { ...answer, revision: 3 } }],
        },
      ],
    ])
      expect(() =>
        checkOrderFeedback(prompt, feedback, model, records),
      ).toThrow();
  });
});
