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

export const sieveOpening: Module = {
  type: "choice",
  levels: [2, 4],
  parameters: { smallMaximum: [3, 10, 6] },
  create(pick, { smallMaximum }) {
    const small = pick(2, smallMaximum!);
    const large = small + pick(2, 5);
    const openings = [small - 1, small, small + 1, large + 1];
    const rotation = pick(0, openings.length - 1);
    const ordered = openings
      .slice(rotation)
      .concat(openings.slice(0, rotation));
    return {
      prompt: `In a model, two sizes of rigid round particles have widths of ${small} mm and ${large} mm. Only particles strictly smaller than the opening pass through a sieve without clogging. Which opening allows all smaller particles through while keeping the larger ones?`,
      choices: ordered.map((width) => ({
        id: `opening-${width}`,
        text: `${width} mm`,
      })),
      answer: `opening-${small + 1}`,
      reasoning: `An opening must be wider than ${small} mm and no wider than ${large} mm. Among the choices, ${small + 1} mm meets both conditions.`,
      witness: [small, large, ...ordered],
    };
  },
  check({ answer, choices, witness }) {
    if (witness.length !== 6 || choices?.length !== 4) return false;
    const [small, large, ...widths] = witness;
    if (!widths.every(Number.isSafeInteger) || new Set(widths).size !== 4)
      return false;
    if (
      choices.some(
        (choice, index) =>
          choice.id !== `opening-${widths[index]}` ||
          choice.text !== `${widths[index]} mm`,
      )
    )
      return false;
    const matching = widths.filter(
      (width) => small! < width && large! >= width,
    );
    return matching.length === 1 && answer === `opening-${matching[0]}`;
  },
};
