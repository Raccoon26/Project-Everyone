import type { Module } from "../generator-contract.ts";

export const linearEquilibrium: Module = {
  type: "numeric",
  levels: [4, 8],
  parameters: { limit: [4, 25, 12] },
  create(pick, { limit }) {
    const q = pick(1, limit!);
    const s = pick(1, 4);
    const d = pick(1, 5);
    const intercept = (s + d) * q;
    return {
      prompt: `In a stylized market, supply price is ${s}q and demand price is ${intercept} − ${d}q. At which nonnegative quantity q are the prices equal?`,
      answer: String(q),
      reasoning: "Set the two affine prices equal and solve for the quantity.",
      witness: [s, d, intercept],
    };
  },
  check({ answer, witness }) {
    const [s, d, intercept] = witness as [number, number, number];
    const q = Number(answer);
    return s > 0 && d > 0 && q >= 0 && q * s === intercept - d * q;
  },
};
