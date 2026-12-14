import type { Module } from "../generator-contract.ts";

export const median: Module = {
  type: "numeric",
  levels: [2, 6],
  parameters: { maximum: [5, 100, 30] },
  create(pick, { maximum }) {
    const values = Array.from({ length: 5 }, () => pick(0, maximum!));
    const ordered = [...values].sort((a, b) => a - b);
    return {
      prompt: `Find the median of these five observations: ${values.join(", ")}.`,
      answer: String(ordered[2]),
      reasoning: "Sort the observations and choose the third.",
      witness: values,
    };
  },
  check({ answer, witness }) {
    const value = Number(answer);
    return (
      witness.length === 5 &&
      witness.includes(value) &&
      witness.filter((item) => item < value).length <= 2 &&
      witness.filter((item) => item > value).length <= 2
    );
  },
};
