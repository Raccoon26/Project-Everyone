import type { Module } from "../generator-contract.ts";

function gcd(a: number, b: number): number {
  while (b) [a, b] = [b, a % b];
  return a;
}

export const fractionSum: Module = {
  type: "numeric",
  levels: [1, 4],
  parameters: { maxDenominator: [3, 20, 10] },
  create(pick, { maxDenominator }) {
    const b = pick(2, maxDenominator!);
    const d = pick(2, maxDenominator!);
    const a = pick(1, b - 1);
    const c = pick(1, d - 1);
    const denominator = b * d;
    const numerator = a * d + c * b;
    const divisor = gcd(numerator, denominator);
    return {
      prompt: `Add ${a}/${b} and ${c}/${d}. Give the simplified fraction.`,
      answer: `${numerator / divisor}/${denominator / divisor}`,
      reasoning: "Use a common denominator, add the numerators, and reduce.",
      witness: [a, b, c, d],
    };
  },
  check({ answer, witness }) {
    const [a, b, c, d] = witness as [number, number, number, number];
    const [n, k] = answer.split("/").map(Number) as [number, number];
    if (
      ![a, b, c, d, n, k].every(Number.isSafeInteger) ||
      k <= 0 ||
      b <= a ||
      d <= c ||
      n <= 0
    )
      return false;
    for (let divisor = 2; divisor <= Math.min(n, k); divisor++)
      if (n % divisor === 0 && k % divisor === 0) return false;
    return Math.abs(n / k - (a / b + c / d)) < 1e-12;
  },
};

export const linearEquation: Module = {
  type: "numeric",
  levels: [3, 6],
  parameters: { maximum: [3, 40, 15] },
  create(pick, { maximum }) {
    const slope = pick(2, maximum!);
    const x = pick(-maximum!, maximum!);
    const intercept = pick(0, maximum!);
    return {
      prompt: `Solve ${slope}x + ${intercept} = ${slope * x + intercept} for x.`,
      answer: String(x),
      reasoning: "Subtract the intercept, then divide by the nonzero slope.",
      witness: [slope, intercept, slope * x + intercept],
    };
  },
  check({ answer, witness }) {
    const [a, b, c] = witness as [number, number, number];
    return (
      a > 0 && Number.isInteger(Number(answer)) && a * Number(answer) + b === c
    );
  },
};
