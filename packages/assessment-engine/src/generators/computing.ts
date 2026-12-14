import type { Module } from "../generator-contract.ts";

export const filterCount: Module = {
  type: "numeric",
  levels: [3, 7],
  parameters: { size: [3, 10, 6] },
  create(pick, { size }) {
    const limit = pick(2, 8);
    const values = Array.from({ length: size! }, () => pick(0, 10));
    const matches = values.filter((value) => value > limit);
    return {
      prompt: `A filter keeps values strictly greater than ${limit}. How many values does it keep from [${values.join(", ")}]?`,
      answer: String(matches.length),
      reasoning: "Inspect each input. Equal values are excluded.",
      witness: [limit, ...values],
    };
  },
  check({ answer, witness: [limit, ...values] }) {
    let excluded = 0;
    for (const value of values) if (value <= limit!) excluded++;
    return Number(answer) + excluded === values.length;
  },
};
