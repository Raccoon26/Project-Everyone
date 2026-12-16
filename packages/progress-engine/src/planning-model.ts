import { z } from "zod";
import {
  contentId,
  countryCode,
  date,
  key,
  revision,
} from "../../content-schema/src/model.ts";
import {
  difficulty,
  questionTypes,
  token,
} from "../../content-schema/src/questions.ts";
import { purposes, limit } from "../../planning-engine/src/assessment.ts";
import { policyVersion } from "../../planning-engine/src/calendar.ts";

const usableMinutes = z.number().int().min(0).max(720);
export const levelNumber = z.number().int().min(0).max(9);
export const availability = z
  .strictObject({
    start: date,
    target: date,
    weekday: z.array(usableMinutes).length(7),
    exceptions: z
      .array(z.strictObject({ day: date, minutes: usableMinutes }))
      .max(365)
      .refine(
        (values) =>
          new Set(values.map(({ day }) => day)).size === values.length,
      ),
    dailyMaximum: usableMinutes,
    weeklyMaximum: z.number().int().min(0).max(5040),
    rest: usableMinutes,
    window: z.enum(["any", "morning", "afternoon"]),
  })
  .refine(
    ({ start, target }) =>
      start <= target &&
      Date.parse(target) - Date.parse(start) <= 3660 * 86_400_000,
  );
export const goalTypes = [
  "discipline",
  "course",
  "restart",
  "level",
  "concept",
  "curriculum",
  "entrance",
  "language",
  "qualification",
  "degree",
  "work",
  "research",
] as const;
export const activityTypes = [
  "read",
  "concept",
  "example",
  "practice",
  "application",
  "advanced",
  "mistake",
  "card",
  "unit",
  "course",
  "mock",
  "custom",
] as const;
export const assessmentTarget = z
  .strictObject({
    discipline: contentId.optional(),
    course: contentId.optional(),
    unit: contentId.optional(),
    concept: contentId.optional(),
    objective: contentId.optional(),
    prerequisite: contentId.optional(),
    level: levelNumber.optional(),
    difficulty: z.enum(difficulty).optional(),
    type: z.enum(questionTypes).optional(),
    country: countryCode.optional(),
    subdivision: z
      .string()
      .regex(/^[A-Z]{2}-[A-Z0-9]{1,3}$/u)
      .optional(),
    curriculum: contentId.optional(),
    curriculumRevision: revision.optional(),
    exam: contentId.optional(),
    examRevision: revision.optional(),
  })
  .refine(
    ({
      country,
      subdivision,
      curriculum,
      curriculumRevision,
      exam,
      examRevision,
    }) =>
      (!subdivision || subdivision.startsWith(country + "-")) &&
      (!curriculumRevision || !!curriculum) &&
      (!examRevision || !!exam),
  );
export const assessmentBlueprint = z
  .strictObject({
    id: token,
    revision: z.literal(1),
    purpose: z.enum(purposes),
    count: z.number().int().min(1).max(limit),
    mode: z.enum(["fixed", "generated", "mixed"]),
    seed: z.number().int().min(0).max(0xffffffff),
    order: z.boolean(),
    choices: z.boolean(),
    target: assessmentTarget,
    sections: z
      .array(
        z.strictObject({
          id: token,
          count: z.number().int().min(1).max(limit),
          points: z.number().min(0.01).max(1e5),
          penalty: z.number().min(0).max(1e5),
          minutes: z.number().int().min(1).max(720).optional(),
          target: assessmentTarget,
        }),
      )
      .min(1)
      .max(20),
    time: z.strictObject({
      minutes: usableMinutes,
      extra: usableMinutes,
      pause: z.boolean(),
      back: z.boolean(),
      expiration: z.enum(["submit", "end"]),
    }),
    tools: z.array(z.enum(["scratch", "calculator"])).max(2),
    disclosure: z.enum(["after-submit", "protected"]),
    unseen: z.boolean(),
    excludeMistakes: z.boolean(),
  })
  .refine(
    ({ count, sections }) =>
      sections.reduce((sum, value) => sum + value.count, 0) === count &&
      new Set(sections.map(({ id }) => id)).size === sections.length,
  );
export const planFields = {
  title: z.string().trim().min(1).max(160),
  goalType: z.enum(goalTypes),
  goal: z.string().max(360).optional(),
  currentLevel: levelNumber,
  targetLevel: levelNumber,
  importance: z.number().int().min(0).max(3),
  calendar: availability,
  policyVersion: z.literal(policyVersion),
  release: token.optional(),
  diagnostics: z.array(z.uuid()).max(20),
};
export const safetyTime = z.number().int().min(0).max(253_402_300_799_999);
export const examClock = z.strictObject({
  at: safetyTime,
  elapsed: safetyTime,
  paused: z.boolean(),
});
export const keyFields = z.array(key).max(100);
