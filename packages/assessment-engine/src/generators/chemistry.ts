import type { Module } from "../generator-contract.ts";

export const molecularRatio: Module = {
  type: "numeric",
  levels: [3, 6],
  parameters: { maximum: [2, 20, 8] },
  create(pick, { maximum }) {
    const amount = pick(1, maximum!);
    return {
      prompt: `In the formula CO₂, each molecule has two oxygen atoms. How many oxygen atoms are represented by ${amount} molecules?`,
      answer: String(2 * amount),
      reasoning: "Use the oxygen subscript to count atoms per molecule.",
      witness: [amount],
    };
  },
  check({ answer, witness }) {
    const value = Number(answer);
    return (
      Number.isInteger(value) &&
      value > 0 &&
      value % 2 === 0 &&
      value / 2 === witness[0]
    );
  },
};
