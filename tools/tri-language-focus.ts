import {
  identity,
  type ContentRecord,
} from "../packages/content-schema/src/model.ts";

export function matchingFocus(
  policy: { strategy: string; discipline: string; unit: string },
  unit: ContentRecord,
) {
  if (
    policy.strategy !== "subject-depth-first" ||
    !policy.discipline ||
    !policy.unit
  )
    throw new Error("An exact subject and unit checkpoint is required");
  return (
    unit.kind === "unit" &&
    unit.disciplines.length === 1 &&
    unit.disciplines[0] === policy.discipline &&
    identity(unit) === policy.unit
  );
}

export function localizedSteps(explanation: string) {
  const steps = explanation.split(" // ").map((step) => step.trim());
  if (steps.some((step) => !step)) throw new Error("Empty explanation step");
  return steps;
}

export function completionFeedback(fields: string[], expected: number) {
  if (
    !Number.isSafeInteger(expected) ||
    expected <= 0 ||
    fields.length !== expected + 3 ||
    fields.some((value) => !value.trim())
  )
    throw new Error(
      "Keep the exact number of explanation steps and final misconception",
    );
  return {
    answerText: fields[0]!,
    keyIdea: fields[1]!,
    steps: fields.slice(2, -1),
    misconception: fields.at(-1)!,
  };
}
