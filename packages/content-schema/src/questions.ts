import { z } from "zod";

export const questionTypes = [
  "choice",
  "multiple",
  "boolean",
  "text",
  "numeric",
  "symbolic",
  "blank",
  "order",
  "match",
  "classify",
  "table",
  "matrix",
  "proof",
  "practical",
] as const;
export type QuestionType = (typeof questionTypes)[number];
export const difficulty = ["introductory", "standard", "advanced"] as const;
export const token = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/u);
const label = z
  .string()
  .min(1)
  .max(400)
  .refine(
    (value) =>
      value.trim().length > 0 &&
      !/<\/?[a-z][^<>]*>|<!--|<!doctype/iu.test(value),
  );
const option = z.strictObject({ id: token, text: label });
export const normalizeLabel = (value: string) =>
  value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
const options = z
  .array(option)
  .min(2)
  .max(16)
  .refine(
    (items) =>
      new Set(items.map(({ id }) => id)).size === items.length &&
      new Set(items.map(({ text }) => normalizeLabel(text))).size ===
        items.length,
    "Use distinct stable option IDs and labels",
  );
const fields = z
  .array(option)
  .min(1)
  .max(24)
  .refine(
    (items) => new Set(items.map(({ id }) => id)).size === items.length,
    "Use distinct field IDs",
  );
export const questionDetails = z.strictObject({
  level: z.number().int().min(0).max(9),
  difficulty: z.enum(difficulty),
  minutes: z.number().int().min(1).max(240).optional(),
  choices: options.optional(),
  fields: fields.optional(),
  categories: options.optional(),
  unitLabel: label.optional(),
  part: token.optional(),
  mode: z.enum(["practice", "restricted"]).optional(),
  validity: z
    .strictObject({
      asOf: z.iso.date(),
      effectiveOn: z.iso.date(),
      endsBefore: z.iso.date().optional(),
      reviewedOn: z.iso.date(),
      reviewBy: z.iso.date(),
    })
    .refine(
      (dates) =>
        dates.effectiveOn <= dates.asOf &&
        (!dates.endsBefore || dates.asOf < dates.endsBefore) &&
        dates.reviewedOn <= dates.asOf &&
        dates.asOf < dates.reviewBy,
      "Use a valid historical or current reference period",
    )
    .optional(),
});
export const choiceAnswer = z
  .array(token)
  .min(1)
  .max(16)
  .refine((ids) => new Set(ids).size === ids.length);
export const generatorDetails = z.strictObject({
  module: token,
  version: z.number().int().min(1).max(65535),
  level: z.number().int().min(0).max(9),
  difficulty: z.enum(difficulty),
  type: z.enum(["numeric", "choice"]),
  parameters: z
    .record(
      z.string().regex(/^[a-z][a-zA-Z0-9]{0,23}$/u),
      z.number().int().min(-10000).max(10000),
    )
    .refine((value) => Object.keys(value).length <= 12),
});

export type QuestionDetails = z.infer<typeof questionDetails>;
export type GeneratorDetails = z.infer<typeof generatorDetails>;

export function questionInputProblem(
  type: QuestionType,
  details?: QuestionDetails,
) {
  const needsChoices = ["choice", "multiple", "boolean", "order"].includes(
    type,
  );
  const needsFields = [
    "blank",
    "match",
    "classify",
    "table",
    "matrix",
  ].includes(type);
  const needsCategories = ["match", "classify"].includes(type);
  if (
    needsChoices !== Boolean(details?.choices) ||
    needsFields !== Boolean(details?.fields) ||
    needsCategories !== Boolean(details?.categories)
  )
    return "Input definition is incompatible with the question type";
  if (
    type === "boolean" &&
    (details?.choices?.length !== 2 ||
      !details.choices.some(({ id }) => id === "true") ||
      !details.choices.some(({ id }) => id === "false"))
  )
    return "Use the stable IDs true and false";
  if (type === "match" && details!.categories!.length < details!.fields!.length)
    return "Matching requires a different target for each field";
  return undefined;
}
