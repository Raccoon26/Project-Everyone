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

export const conditionalUpdate: Module = {
  type: "numeric",
  levels: [2, 4],
  parameters: { maximum: [6, 30, 12] },
  create(pick, { maximum }) {
    const initial = pick(2, maximum!);
    const increase = pick(1, 4);
    const current = initial + increase;
    const threshold = current + pick(-2, 2);
    const whenTrue = pick(3, 5);
    const otherwise = pick(0, 2);
    const chosen = current >= threshold ? whenTrue : otherwise;
    return {
      prompt: `Start with x = ${initial}. Add ${increase} to x. If the new x is at least ${threshold}, add ${whenTrue} to x; otherwise add ${otherwise}. What is the final value of x?`,
      answer: String(current + chosen),
      reasoning: `The first instruction gives ${current}. Since ${current} ${current >= threshold ? "is" : "is not"} at least ${threshold}, add ${chosen} to get ${current + chosen}.`,
      witness: [initial, increase, threshold, whenTrue, otherwise],
    };
  },
  check({ answer, witness }) {
    if (witness.length !== 5 || !witness.every(Number.isSafeInteger))
      return false;
    const [initial, increase, threshold, whenTrue, otherwise] = witness;
    const current = initial! + increase!;
    const expected =
      current < threshold! ? current + otherwise! : current + whenTrue!;
    return Number(answer) === expected;
  },
};
