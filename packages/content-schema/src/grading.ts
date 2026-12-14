import { z } from "zod";
import { choiceAnswer, token } from "./questions.ts";

export const gradingValue = z.string().min(1).max(512);
const point = z.number().int().min(1).max(10000);
const penalty = z.number().int().nonnegative().max(10000);
const decimal = z.string().regex(/^\d{1,32}(?:\.\d{1,32})?$/u);
const key = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]*:[a-z0-9][a-z0-9-]{0,95}$/u),
  revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
});
const matchText = {
  normalization: z.enum(["none", "NFC", "NFKC"]),
  trim: z.boolean(),
  ignoreCase: z.boolean(),
  ignorePunctuation: z.boolean(),
};
export const unitIds = [
  "m",
  "cm",
  "km",
  "s",
  "min",
  "m/s",
  "km/h",
  "K",
  "°C",
  "°F",
  "A",
] as const;
export const gradingRule = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("choice") }),
  z.strictObject({
    kind: z.literal("multiple"),
    method: z.enum(["exact", "proportional"]),
    penalty,
    required: choiceAnswer.optional(),
  }),
  z.strictObject({ kind: z.literal("text"), ...matchText }),
  z.strictObject({
    kind: z.literal("numeric"),
    decimal: z.enum(["dot", "comma"]),
    format: z.enum(["number", "reduced-fraction"]).optional(),
    absolute: decimal.optional(),
    relative: decimal.optional(),
    unit: z
      .strictObject({
        expected: z.enum(unitIds),
        required: z.boolean(),
        convert: z.boolean(),
      })
      .optional(),
    significant: z.number().int().min(1).max(32).optional(),
    roundedPlaces: z.number().int().min(0).max(16).optional(),
  }),
  z.strictObject({
    kind: z.literal("symbolic"),
    variable: z.string().regex(/^[a-z]$/u),
    form: z.enum(["polynomial", "linear-equation"]),
  }),
  z.strictObject({
    kind: z.literal("cells"),
    method: z.enum(["exact", "weighted"]),
    penalty,
    slots: z
      .array(
        z.strictObject({
          id: token,
          points: point,
          match: z.enum(["id", "text", "number"]),
        }),
      )
      .min(1)
      .max(24)
      .refine(
        (items) => new Set(items.map(({ id }) => id)).size === items.length,
      ),
  }),
  z.strictObject({ kind: z.literal("manual") }),
]);
export const gradingPolicy = z
  .strictObject({
    version: z.literal(1),
    maximum: point,
    rule: gradingRule,
    effectiveOn: z.iso.date(),
    endsBefore: z.iso.date().optional(),
    curriculum: key.optional(),
    exam: key.optional(),
    year: z.number().int().min(1900).max(9999).optional(),
    reveal: z.enum(["submitted", "study", "protected"]),
  })
  .refine(
    (policy) => !policy.endsBefore || policy.effectiveOn < policy.endsBefore,
  );
export const gradingCells = z
  .record(token, z.array(gradingValue).min(1).max(8))
  .refine(
    (cells) =>
      Object.keys(cells).length >= 1 && Object.keys(cells).length <= 24,
  );
export const gradingExplanation = z.strictObject({
  answer: gradingValue,
  keyIdea: gradingValue,
  steps: z.array(gradingValue).min(1).max(12),
  alternatives: z.array(gradingValue).max(8).optional(),
  misconceptions: z
    .array(
      z.strictObject({
        code: token,
        text: gradingValue,
      }),
    )
    .max(12)
    .optional(),
  review: gradingValue.optional(),
});
export type GradingPolicy = z.infer<typeof gradingPolicy>;
export type GradingRule = z.infer<typeof gradingRule>;
export type GradingCells = z.infer<typeof gradingCells>;
export type GradingExplanation = z.infer<typeof gradingExplanation>;
