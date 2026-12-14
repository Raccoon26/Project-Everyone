import type { Option } from "./contracts.ts";

export type Draw = (min: number, max: number) => number;
export type Draft = {
  prompt: string;
  choices?: Option[];
  answer: string;
  reasoning: string;
  witness: readonly number[];
};
export type ParameterRange = Record<
  string,
  readonly [minimum: number, maximum: number, fallback: number]
>;
export type Module = {
  type: "numeric" | "choice";
  levels: readonly [number, number];
  parameters: ParameterRange;
  create: (pick: Draw, parameters: Record<string, number>) => Draft;
  check: (result: Draft) => boolean;
};

export const numeric = (value: number) =>
  Number.isFinite(value) ? String(Number(value.toFixed(8))) : "";
export function boundedParameters(
  ranges: ParameterRange,
  input: Record<string, number>,
) {
  if (Object.keys(input).some((key) => !Object.hasOwn(ranges, key))) {
    throw new Error("Unknown generator parameter");
  }
  return Object.fromEntries(
    Object.entries(ranges).map(([key, [min, max, fallback]]) => {
      const value = input[key] ?? fallback;
      if (!Number.isInteger(value) || value < min || value > max)
        throw new Error("Generator parameter out of range");
      return [key, value];
    }),
  );
}
