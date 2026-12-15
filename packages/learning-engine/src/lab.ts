import type { LabConfiguration } from "../../content-schema/src/laboratory.ts";

export type LabInput = Record<string, { value: number; unit: string }>;
export type Observation = {
  x: number;
  y: number;
  z?: number;
  label?: string;
  detail?: string;
};
export const initialSeed = 1238233;
const modelUnits = {
  quadratic: { a: "1", b: "1", c: "1" },
  orbit: { radius: "relative", tilt: "°" },
  sample: { probability: "1" },
  series: { factor: "1" },
  evidence: { focus: "item" },
} satisfies Record<LabConfiguration["model"], Record<string, string>>;

export function labDefaults(
  config: LabConfiguration,
  parameters: Record<string, unknown>,
): LabInput {
  const units: Record<string, string> = modelUnits[config.model];
  if (
    Object.keys(units).length !== config.variables.length ||
    Object.keys(parameters).length !== config.variables.length ||
    config.variables.some((row) => units[row.key] !== row.unit)
  )
    throw new Error("Unknown laboratory variables or units");
  const needsSeries = config.model === "series" || config.model === "evidence";
  if (
    needsSeries !== Boolean(config.series) ||
    (config.series && config.samples !== config.series.length) ||
    config.checks.some((item) => item.row >= config.samples)
  )
    throw new Error("Invalid observation or validation range");
  const range = (key: string) =>
    config.variables.find((row) => row.key === key);
  const probability = range("probability"),
    focus = range("focus"),
    radius = range("radius"),
    tilt = range("tilt");
  if (
    (probability && (probability.minimum < 0 || probability.maximum > 1)) ||
    (focus &&
      (focus.minimum !== 1 || focus.maximum !== config.series?.length)) ||
    (radius && radius.minimum <= 0) ||
    (tilt && (tilt.minimum < 0 || tilt.maximum > 90))
  )
    throw new Error("Model domain exceeded");
  const values = Object.fromEntries(
    config.variables.map(({ key, unit }) => [
      key,
      { value: parameters[key] as number, unit },
    ]),
  );
  checkInputs(config, values, initialSeed);
  return values;
}

function checkInputs(config: LabConfiguration, input: LabInput, seed: number) {
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw new Error("Invalid seed");
  if (Object.keys(input).length !== config.variables.length)
    throw new Error("Unexpected laboratory inputs");
  const result: Record<string, number> = {};
  for (const { key, unit, minimum, maximum } of config.variables) {
    const item = Object.hasOwn(input, key) ? input[key] : undefined;
    if (
      !item ||
      item.unit !== unit ||
      !Number.isFinite(item.value) ||
      item.value < minimum ||
      item.value > maximum ||
      (key === "focus" && !Number.isInteger(item.value))
    )
      throw new Error("Invalid value or unit for " + key);
    result[key] = item.value;
  }
  return result;
}

function evaluator(
  config: LabConfiguration,
  input: LabInput,
  seed: number,
): (i: number) => Observation {
  const p = checkInputs(config, input, seed);
  const angle = ((p.tilt ?? 0) * Math.PI) / 180;
  let successes = 0;
  let random = seed;
  switch (config.model) {
    case "quadratic":
      return (i) => {
        const x = (8 * i) / (config.samples - 1) - 4;
        return { x, y: p.a! * x * x + p.b! * x + p.c! };
      };
    case "orbit":
      return (i) => {
        const phase = (2 * Math.PI * i) / (config.samples - 1);
        const offset = p.radius! * Math.sin(phase);
        return {
          x: p.radius! * Math.cos(phase),
          y: offset * Math.cos(angle),
          z: offset * Math.sin(angle),
        };
      };
    case "sample":
      return (i) => {
        random = (Math.imul(1664525, random) + 1013904223) >>> 0;
        if (random / 0x100000000 < p.probability!) successes++;
        return { x: i + 1, y: successes / (i + 1) };
      };
    case "series":
      return (i) => {
        const point = config.series![i]!;
        return { ...point, y: point.y * p.factor! };
      };
    case "evidence":
      return (i) => {
        const point = config.series![i]!;
        return { ...point, y: i + 1 === p.focus ? 1 : 0 };
      };
  }
}

export function verifyLab(config: LabConfiguration, defaults: LabInput) {
  const observe = evaluator(config, defaults, initialSeed);
  const rows = Array.from({ length: config.samples }, (_, i) => observe(i));
  if (
    config.checks.some(
      ({ row, expected, tolerance }) =>
        Math.abs(rows[row]!.y - expected) > tolerance,
    )
  )
    throw new Error("Laboratory reference observation differs");
  return rows;
}

export async function runLab(
  config: LabConfiguration,
  inputs: LabInput,
  seed: number,
  options: {
    signal: AbortSignal;
    checkpoint?: (complete: number, total: number) => Promise<void> | void;
  },
) {
  const observe = evaluator(config, inputs, seed);
  if (config.samples < 2 || config.samples > 2048)
    throw new Error("Laboratory sample budget exceeded");
  const rows: Observation[] = [];
  let cpuMs = 0;
  for (let offset = 0; offset < config.samples; offset += 32) {
    options.signal.throwIfAborted();
    await new Promise<void>((resolve) => globalThis.setTimeout(resolve, 0));
    await options.checkpoint?.(offset, config.samples);
    options.signal.throwIfAborted();
    const start = performance.now();
    for (let i = offset; i < Math.min(offset + 32, config.samples); i++)
      rows.push(observe(i));
    cpuMs += performance.now() - start;
    if (cpuMs > 100) throw new Error("Laboratory calculation time exceeded");
  }
  return { rows, cpuMs };
}

export const labPath = ({ id, revision }: { id: string; revision: number }) =>
  `/laboratory/${encodeURIComponent(id.split(":")[1]!)}/${revision}/`;
