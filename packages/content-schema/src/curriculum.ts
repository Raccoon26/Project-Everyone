import { z } from "zod";

const label = z
  .string()
  .trim()
  .min(1)
  .max(320)
  .refine((value) => !/[<>]/u.test(value));
const code = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/u);
const commonLevel = z.number().int().min(0).max(9);
const day = z.iso.date();

export const educationPeriod = z
  .strictObject({
    effectiveOn: day,
    endsBefore: day.optional(),
    reviewedOn: day,
    review: z.enum(["reviewed", "pending"]),
    sourceVersion: label,
  })
  .refine(
    (value) => !value.endsBefore || value.effectiveOn < value.endsBefore,
    {
      path: ["endsBefore"],
      message: "The exclusive end date must follow the start date",
    },
  );

export const curriculumDetails = z.strictObject({
  period: educationPeriod,
  institution: label,
  stage: z.enum([
    "early-years",
    "school",
    "university",
    "graduate",
    "adult",
    "vocational",
    "qualification",
    "other",
  ]),
  assessment: label,
});

export const levelAlignment = z
  .strictObject({
    relation: z.enum([
      "one-to-one",
      "one-to-many",
      "many-to-one",
      "partial",
      "none",
      "pending",
    ]),
    levels: z.array(commonLevel).max(10),
    localStages: z.array(code).min(1),
    subject: label,
    depth: label,
    basis: label,
    limitations: label,
    review: z.enum(["reviewed", "pending"]),
  })
  .refine(
    ({ relation, levels, localStages, review }) => {
      if (
        new Set(levels).size !== levels.length ||
        new Set(localStages).size !== localStages.length
      )
        return false;
      if (relation === "one-to-one")
        return (
          levels.length === 1 &&
          localStages.length === 1 &&
          review === "reviewed"
        );
      if (relation === "one-to-many")
        return (
          levels.length > 1 && localStages.length === 1 && review === "reviewed"
        );
      if (relation === "many-to-one")
        return (
          levels.length === 1 && localStages.length > 1 && review === "reviewed"
        );
      if (relation === "partial")
        return levels.length > 0 && review === "reviewed";
      return (
        levels.length === 0 &&
        review === (relation === "none" ? "reviewed" : "pending")
      );
    },
    {
      message:
        "Use the local stages, common levels and review state required by the relation",
    },
  );

export const examDetails = z
  .strictObject({
    period: educationPeriod,
    type: z.enum([
      "school",
      "entrance",
      "language",
      "university",
      "vocational",
      "professional",
      "practice",
    ]),
    authority: label,
    year: z.number().int().min(1000).max(9999),
    stage: label,
    origin: z.enum(["official", "independent-practice"]),
    policy: z.enum(["official-verified", "practice", "pending", "protected"]),
    sections: z
      .array(
        z.strictObject({
          name: label,
          formats: z.array(code).min(1),
          minutes: z.number().int().positive(),
          points: z.number().nonnegative(),
          partialCredit: z.boolean(),
        }),
      )
      .min(1)
      .max(64),
  })
  .refine(
    ({ origin, policy }) =>
      origin === "official"
        ? policy !== "practice"
        : policy !== "official-verified",
    {
      path: ["policy"],
      message: "An official score requires an official verified policy",
    },
  );

export function periodStatus(
  period: z.infer<typeof educationPeriod>,
  asOf: string,
) {
  if (asOf < period.effectiveOn) return "upcoming";
  if (period.endsBefore && asOf >= period.endsBefore) return "ended";
  return "current";
}
