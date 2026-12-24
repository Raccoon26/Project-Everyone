import { describe, it, expect } from "vitest";
import {
  matchingFocus,
  localizedSteps,
  completionFeedback,
} from "../../tools/tri-language-focus.ts";
import type { ContentRecord } from "../../packages/content-schema/src/model.ts";
describe("trilingual subject checkpoints", () => {
  const policy = {
    strategy: "subject-depth-first",
    discipline: "discipline:01",
    unit: "unit:quantity-object-match@1",
  };
  const unit = {
    kind: "unit",
    disciplines: [policy.discipline],
    id: "unit:quantity-object-match",
    revision: 1,
  } as ContentRecord;
  it("retains the exact active prerequisite unit even when a different field has fewer questions", () => {
    expect(matchingFocus(policy, unit)).toBe(true);
    expect(matchingFocus(policy, { ...unit, revision: 2 })).toBe(false);
    expect(
      matchingFocus(policy, { ...unit, disciplines: ["discipline:02"] }),
    ).toBe(false);
    expect(
      matchingFocus(policy, { ...unit, id: "unit:addition-number-bonds" }),
    ).toBe(false);
    expect(() => matchingFocus({ ...policy, unit: "" }, unit)).toThrow();
  });
  it("keeps one, two and three steps aligned with the original feedback and rejects extra or missing data", () => {
    for (const n of [1, 2, 3]) {
      const steps = Array.from({ length: n }, (_, i) => String(i + 1));
      const row = ["answer", "idea", ...steps, "misconception"];
      expect(completionFeedback(row, n).steps).toEqual(steps);
      expect(completionFeedback(row, n).misconception).toBe("misconception");
      expect(() => completionFeedback(row, n + 1)).toThrow();
      expect(() => completionFeedback([...row, "extra"], n)).toThrow();
      expect(localizedSteps(steps.join(" // "))).toEqual(steps);
    }
    expect(() =>
      completionFeedback(["answer", "idea", " ", "misconception"], 1),
    ).toThrow();
    expect(() => localizedSteps("first //  // last")).toThrow();
  });
});
