import { z } from "zod";

const label = z.string().trim().min(1).max(160);
const prose = z.string().trim().min(1).max(1600);
const level = z.number().int().min(0).max(9);
const number = z.number().min(-1_000_000).max(1_000_000);
const inputKey = z.enum([
  "a",
  "b",
  "c",
  "radius",
  "tilt",
  "probability",
  "factor",
  "focus",
]);
export const labModels = [
  "quadratic",
  "orbit",
  "sample",
  "series",
  "evidence",
] as const;

export const labLesson = z.strictObject({
  profiles: z
    .array(
      z.strictObject({
        level,
        guidance: prose,
        formula: label.optional(),
        detail: prose.optional(),
      }),
    )
    .min(1)
    .max(10)
    .refine(
      (rows) => new Set(rows.map((row) => row.level)).size === rows.length,
    ),
  assumptions: prose,
  limitations: prose,
  alternative: prose,
  steps: z.array(prose).min(2).max(8),
  explanation: prose,
});

const axis = z.strictObject({ label, unit: label });
export const labConfiguration = z.strictObject({
  schemaVersion: z.literal(1),
  model: z.enum(labModels),
  variables: z
    .array(
      z.strictObject({
        key: inputKey,
        label,
        unit: label,
        minimum: number,
        maximum: number,
        minLevel: level,
      }),
    )
    .min(1)
    .max(3)
    .refine(
      (rows) =>
        new Set(rows.map((row) => row.key)).size === rows.length &&
        rows.every((row) => row.minimum < row.maximum),
    ),
  axes: z.tuple([axis, axis]),
  samples: z.number().int().min(2).max(2048),
  series: z
    .array(
      z.strictObject({ x: number, y: number, label, detail: prose.optional() }),
    )
    .min(2)
    .max(64)
    .optional(),
  checks: z
    .array(
      z.strictObject({
        row: z.number().int().nonnegative(),
        expected: number,
        tolerance: z.number().min(0).max(0.2),
      }),
    )
    .min(1)
    .max(8),
});
export type LabLesson = z.infer<typeof labLesson>;
export type LabConfiguration = z.infer<typeof labConfiguration>;
