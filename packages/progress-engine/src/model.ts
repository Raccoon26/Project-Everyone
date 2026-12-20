import { z } from "zod";
import {
  contentId,
  countryCode,
  date,
  digest,
  key,
  localeCode,
  revision,
} from "../../content-schema/src/model.ts";
import {
  difficulty,
  questionTypes,
  token,
} from "../../content-schema/src/questions.ts";
import type { Session } from "../../assessment-engine/src/contracts.ts";
import {
  activityTypes,
  assessmentBlueprint,
  examClock,
  keyFields,
  levelNumber,
  planFields,
  safetyTime,
} from "./planning-model.ts";
import {
  intervals,
  parametersVersion,
  ratings,
  schedulerId,
  schedulerVersion,
} from "../../review-engine/src/scheduler.ts";

export const uuid = z.uuid();
export const rowId = z
  .string()
  .max(360)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9:@.~-]*$/u);
const text = z.string().max(24000);
const name = z.string().trim().min(1).max(160);
const tag = z.string().trim().min(1).max(40);
const time = z.number().int().min(0).max(8_640_000_000_000_000);
const reviewTime = time.max(253_402_300_799_999);
export const reviewModes = ["same", "related", "variant"] as const;
const reviewTarget = z.strictObject({
  item: rowId,
  mode: z.enum(reviewModes),
});
const level = z.number().int().min(0).max(9);
const explanation = z.enum(["easy", "standard", "expert"]);
const position = z
  .string()
  .max(240)
  .regex(/^[\p{L}\p{N}\p{M}_-]+$/u);
const zoneCache = new Map<string, Intl.DateTimeFormat>();
function formatter(zone: string) {
  let result = zoneCache.get(zone);
  if (!result) {
    result = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    if (zoneCache.size > 48) zoneCache.clear();
    zoneCache.set(zone, result);
  }
  return result;
}
export function localDay(at: number, zone: string) {
  const parts = formatter(zone).formatToParts(at);
  const find = (part: string) => parts.find(({ type }) => type === part)!.value;
  return (
    find("year").padStart(4, "0") + "-" + find("month") + "-" + find("day")
  );
}
export const clockZone = () =>
  Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const tz = z
  .string()
  .min(1)
  .max(64)
  .refine((zone) => {
    try {
      formatter(zone);
      return true;
    } catch {
      return false;
    }
  });
export const contextSchema = z
  .strictObject({
    discipline: contentId.optional(),
    topic: key.optional(),
    course: key.optional(),
    unit: key.optional(),
    curriculum: key.optional(),
    exam: key.optional(),
    level: level.optional(),
    country: countryCode.optional(),
    subdivision: z
      .string()
      .regex(/^[A-Z]{2}-[A-Z0-9]{1,3}$/u)
      .optional(),
    year: z.number().int().min(1).max(9999).optional(),
    courseUnits: z.number().int().min(0).optional(),
    ui: localeCode.optional(),
    explanation: localeCode.optional(),
    translation: key.optional(),
    target: localeCode.optional(),
    support: localeCode.optional(),
    difficulty: z.enum(difficulty).optional(),
    questionType: z.enum(questionTypes).optional(),
  })
  .refine(
    (value) =>
      !value.subdivision || value.country === value.subdivision.split("-")[0],
  );
export type Context = z.output<typeof contextSchema>;

const cellKey = token.refine(
  (value) => !["constructor", "prototype"].includes(value),
);
export const responseSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("text"), value: z.string().max(4000) }),
  z.strictObject({
    kind: z.literal("choice"),
    ids: z
      .array(cellKey)
      .max(128)
      .refine((ids) => new Set(ids).size === ids.length),
  }),
  z.strictObject({
    kind: z.literal("cells"),
    values: z
      .record(cellKey, z.string().max(4000))
      .refine((values) => Object.keys(values).length <= 128),
  }),
]);
export const replaySchema = z.strictObject({
  rule: key,
  module: token,
  moduleVersion: revision,
  locale: localeCode,
  seed: z.number().int().min(0).max(0xffffffff),
  parameterFingerprint: digest,
  instanceId: digest,
  questionSignature: digest.optional(),
});
const mode = z.enum(["fixed", "generated", "mixed"]);
export const draftSelection = z.strictObject({
  mode,
  count: z.number().int().min(1).max(20),
  seed: replaySchema.shape.seed,
  shuffle: z.boolean(),
  discipline: contentId.optional(),
  topic: contentId.optional(),
  course: contentId.optional(),
  unit: contentId.optional(),
  curriculum: contentId.optional(),
  exam: contentId.optional(),
  country: countryCode.optional(),
  subdivision: contextSchema.shape.subdivision,
  locale: localeCode.optional(),
  level: level.optional(),
  difficulty: z.enum(difficulty).optional(),
  type: z.enum(questionTypes).optional(),
});
const draftEntry = z
  .strictObject({
    key,
    translation: key.optional(),
    replay: replaySchema.optional(),
    grading: key.optional(),
    response: responseSchema.optional(),
    responseState: z.enum(["unanswered", "partial", "answered"]),
    choiceOrder: z
      .array(cellKey)
      .max(128)
      .refine((ids) => new Set(ids).size === ids.length),
  })
  .refine((value) =>
    value.responseState === "unanswered"
      ? !value.response
      : Boolean(value.response),
  );
export const sessionSchema: z.ZodType<Session> = z.strictObject({
  id: uuid,
  version: z.literal(1),
  state: z.enum(["active", "submitted"]),
  selection: draftSelection,
  entries: z.array(draftEntry).min(1).max(20),
  review: z.array(reviewTarget).min(1).max(20).optional(),
});
export const evaluationStates = [
  "CORRECT",
  "INCORRECT",
  "PARTIALLY_CORRECT",
  "UNANSWERED",
  "INVALID_RESPONSE",
  "DEFERRED",
  "MANUAL_REVIEW_REQUIRED",
  "UNAVAILABLE",
  "EVALUATION_ERROR",
] as const;
const score = z
  .strictObject({
    earned: z.number().min(0).max(1e9),
    maximum: z.number().gt(0).max(1e9),
  })
  .refine(({ earned, maximum }) => earned <= maximum);
const examItem = z.strictObject({
  key,
  translation: key.optional(),
  identity: contentId,
  signature: digest,
  section: token,
  replay: replaySchema.optional(),
  stimulus: key.optional(),
  policy: key.optional(),
  difficulty: z.enum(difficulty),
  points: z.number().min(0.01).max(1e5),
  penalty: z.number().min(0).max(1e5),
  choiceOrder: z
    .array(cellKey)
    .max(128)
    .refine((ids) => ids.length === new Set(ids).size),
  response: responseSchema.optional(),
  marked: z.boolean(),
  excluded: z.boolean().optional(),
  opened: z.boolean(),
  observed: z.enum(evaluationStates).optional(),
});
const evaluation = z
  .strictObject({
    status: z.enum(evaluationStates),
    reason: token,
    question: key,
    answer: key.optional(),
    policy: key.optional(),
    rubric: key.optional(),
    evaluator: z.strictObject({ id: token, version: revision }),
    score: score.optional(),
    replay: replaySchema.optional(),
    assisted: z.boolean(),
    concepts: z.array(key).max(100).optional(),
    misconceptionTags: z.array(tag).max(50).optional(),
  })
  .refine(({ status, score }) => {
    if (!score)
      return !["CORRECT", "INCORRECT", "PARTIALLY_CORRECT"].includes(status);
    if (status === "CORRECT") return score.earned === score.maximum;
    if (status === "INCORRECT" || status === "UNANSWERED")
      return score.earned === 0;
    return (
      status === "PARTIALLY_CORRECT" &&
      score.earned > 0 &&
      score.earned < score.maximum
    );
  });

const base = {
  schemaVersion: z.literal(1),
  id: rowId,
  revision,
  at: time,
  day: date,
  zone: tz,
  context: contextSchema,
  content: key.optional(),
  sessionId: uuid.optional(),
};
const located = {
  position: position.optional(),
  scroll: z.number().int().min(0).max(10_000_000).optional(),
  explanation: explanation.optional(),
};
export const goalKinds = [
  "time",
  "attempts",
  "units",
  "course",
  "discipline",
  "level",
  "exam",
  "custom",
] as const;
const pathwayFields = {
  goal: key,
  release: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  algorithm: revision,
  alternative: z.number().int().min(0).max(32),
  steps: z.array(key).max(2000),
  reported: z.array(key).max(2000),
  hidden: z.array(key).max(2000),
  plan: uuid.optional(),
};
export const reviewReasons = [
  "wrong",
  "partial",
  "assisted",
  "revealed",
  "misconception",
  "manual",
  "resolved",
] as const;
export const reviewControls = ["active", "paused", "excluded"] as const;
const schedule = z
  .strictObject({
    schedulerId: z.literal(schedulerId),
    schedulerVersion: z.literal(schedulerVersion),
    parametersVersion: z.literal(parametersVersion),
    state: z.enum(["new", "learning", "relearning", "scheduled"]),
    dueAt: reviewTime,
    lastReviewedAt: reviewTime.optional(),
    interval: z
      .number()
      .int()
      .min(0)
      .max(intervals.at(-1)! * 60_000),
    step: z
      .number()
      .int()
      .min(0)
      .max(intervals.length - 1),
    reviewCount: z.number().int().min(0).max(10_000_000),
    lapseCount: z.number().int().min(0).max(10_000_000),
  })
  .refine(
    (value) =>
      value.lapseCount <= value.reviewCount &&
      (value.reviewCount === 0
        ? value.state === "new" &&
          value.lastReviewedAt === undefined &&
          value.interval === 0 &&
          value.step === 0
        : value.state !== "new" &&
          value.lastReviewedAt !== undefined &&
          value.interval === intervals[value.step]! * 60_000),
  );
const reviewFields = {
  schedule,
  control: z.enum(reviewControls),
  important: z.boolean(),
  created: reviewTime,
  resetAt: reviewTime.optional(),
};
export const rows = z
  .discriminatedUnion("kind", [
    z.strictObject({
      ...base,
      kind: z.literal("event"),
      content: key.optional(),
      sessionId: uuid,
      action: z.enum([
        "open",
        "navigate",
        "explanation-level",
        "complete-request",
        "bookmark-request",
        "restore-position-request",
        "active-time",
      ]),
      ...located,
      milliseconds: z.number().int().min(1).max(15_000).optional(),
    }),
    z.strictObject({
      ...base,
      kind: z.literal("reading"),
      content: key,
      sessionId: uuid,
      ...located,
      completed: revision.optional(),
      completedDay: date.optional(),
      review: z.boolean().optional(),
    }),
    z.strictObject({
      ...base,
      kind: z.literal("session"),
      sessionId: uuid,
      started: time,
      lastActivity: time,
      ended: time.optional(),
      context: contextSchema,
    }),
    z.strictObject({
      ...base,
      kind: z.literal("attempt"),
      content: key,
      sessionId: uuid,
      ordinal: z.number().int().min(0).max(199),
      assessment: z.enum(["diagnostic", "exam"]).optional(),
      assessmentVersion: revision,
      response: responseSchema.optional(),
      result: evaluation,
      resultId: uuid,
      hint: z.boolean(),
      explanationViewed: z.boolean(),
      review: reviewTarget.optional(),
      milliseconds: z.number().int().min(0).max(86_400_000).optional(),
    }),
    z.strictObject({
      ...base,
      kind: z.literal("evaluation"),
      content: key,
      sessionId: uuid,
      attempt: rowId,
      result: evaluation,
      prior: uuid.optional(),
      response: responseSchema.optional(),
    }),
    z.strictObject({
      ...base,
      kind: z.literal("draft"),
      sessionId: uuid,
      release: token,
      page: z.number().int().min(1),
      active: z.boolean(),
      index: z.number().int().min(0).max(19),
      visited: z.array(z.number().int().min(0).max(19)).max(20),
      hints: z
        .array(
          z.tuple([
            z.number().int().min(0).max(19),
            z.number().int().min(0).max(100),
          ]),
        )
        .max(20),
      revealed: z.array(z.number().int().min(0).max(19)).max(20).optional(),
      policies: z
        .array(z.tuple([z.number().int().min(0).max(19), key]))
        .max(20)
        .optional(),
      elapsed: z
        .array(z.number().int().min(0).max(86_400_000))
        .max(20)
        .optional(),
      session: sessionSchema,
    }),
    z.strictObject({
      ...base,
      kind: z.literal("note"),
      title: name,
      body: text,
      tags: z.array(tag).max(20),
      created: time,
    }),
    z.strictObject({
      ...base,
      kind: z.literal("bookmark"),
      content: key,
      title: name,
      tags: z.array(tag).max(20),
      folder: tag.optional(),
      position: position.optional(),
    }),
    z.strictObject({
      ...base,
      kind: z.literal("goal"),
      title: name,
      metric: z.enum(goalKinds),
      period: z.enum(["day", "week", "month", "range"]),
      from: date,
      to: date,
      target: z.number().int().min(1).max(10_000_000),
      active: z.boolean(),
      checked: z.boolean(),
    }),
    z.strictObject({
      ...base,
      kind: z.literal("tombstone"),
      removed: rowId,
      generation: uuid,
    }),
    z.strictObject({
      ...base,
      kind: z.literal("profile"),
      profileId: uuid,
      created: time,
      preferences: z.strictObject({
        defaultPeriod: z.enum(["today", "week", "month", "all"]).optional(),
      }),
    }),
    z.strictObject({
      ...base,
      kind: z.literal("review-item"),
      ...reviewFields,
      content: key,
      sourceAttempt: rowId,
      sourceEvaluation: uuid,
      reason: z.enum(reviewReasons),
      manual: z.boolean(),
      personalReason: z.string().max(1200).optional(),
      memo: z.string().max(2400).optional(),
    }),
    z.strictObject({
      ...base,
      kind: z.literal("review-card"),
      ...reviewFields,
      front: z.string().trim().min(1).max(4000),
      back: z.string().trim().min(1).max(4000),
      form: z.enum(["recall", "cloze"]),
      tags: z.array(tag).max(20),
      decks: z
        .array(rowId)
        .max(20)
        .refine((ids) => ids.length === new Set(ids).size),
      locale: localeCode.optional(),
      linked: rowId.optional(),
    }),
    z.strictObject({
      ...base,
      kind: z.literal("review-deck"),
      title: name,
      category: z.enum([
        "custom",
        "discipline",
        "course",
        "unit",
        "exam",
        "country",
        "mistakes",
        "glossary",
      ]),
    }),
    z.strictObject({
      ...base,
      kind: z.literal("review-event"),
      item: rowId,
      sessionId: uuid,
      previous: schedule,
      resulting: schedule,
      outcome: z.discriminatedUnion("kind", [
        z.strictObject({ kind: z.literal("self"), rating: z.enum(ratings) }),
        z.strictObject({
          kind: z.literal("objective"),
          attempt: rowId,
          evaluation: uuid,
          mode: z.enum(reviewModes),
          status: z.enum(evaluationStates),
          assisted: z.boolean(),
        }),
      ]),
    }),
    z.strictObject({
      ...base,
      kind: z.literal("review-settings"),
      problems: z.number().int().min(0).max(100),
      newCards: z.number().int().min(0).max(100),
      minutes: z.number().int().min(1).max(180),
      include: z.array(z.enum(reviewReasons)).max(reviewReasons.length),
      worldwide: z.boolean(),
      random: z.boolean(),
    }),
    z.strictObject({
      ...base,
      kind: z.literal("review-run"),
      sessionId: uuid,
      cards: z
        .array(rowId)
        .min(1)
        .max(100)
        .refine((ids) => ids.length === new Set(ids).size),
      position: z.number().int().min(0).max(100),
      active: z.boolean(),
      selection: z.string().max(360),
      minutes: z.number().int().min(1).max(180),
    }),
    z.strictObject({
      ...base,
      kind: z.literal("study-plan"),
      ...planFields,
    }),
    z.strictObject({
      ...base,
      kind: z.literal("learning-path"),
      ...pathwayFields,
    }),
    z.strictObject({
      ...base,
      kind: z.literal("learning-path-revision"),
      path: rowId,
      version: revision,
      ...pathwayFields,
    }),
    z.strictObject({
      ...base,
      kind: z.literal("study-task"),
      plan: rowId,
      source: rowId,
      title: name,
      activity: z.enum(activityTypes),
      scheduled: date,
      minutes: z.number().int().min(1).max(720),
      priority: z.number().int().min(0).max(10),
      prerequisites: keyFields,
      locked: z.boolean(),
      completion: uuid.optional(),
      pending: z.boolean().optional(),
      sequence: z.number().int().min(0).max(1000).optional(),
    }),
    z.strictObject({
      ...base,
      kind: z.literal("plan-event"),
      plan: rowId,
      previous: z.number().int().min(0),
      resulting: revision,
      reason: z.enum([
        "create",
        "settings",
        "reschedule",
        "task",
        "completion",
      ]),
      task: rowId.optional(),
    }),
    z.strictObject({
      ...base,
      kind: z.literal("exam-session"),
      sessionId: uuid,
      title: name,
      blueprint: assessmentBlueprint,
      release: token,
      entries: z.array(examItem).min(1).max(200),
      position: z.number().int().min(0).max(199),
      started: safetyTime,
      clock: examClock,
      sectionStart: safetyTime,
      submitted: safetyTime.optional(),
      phase: z.enum(["active", "sealed", "finished"]),
      reason: z.enum(["manual", "expired", "unavailable"]).optional(),
    }),
    z.strictObject({
      ...base,
      kind: z.literal("exam-result"),
      sessionId: uuid,
      title: name,
      duration: safetyTime,
      submitted: safetyTime,
      attempts: z
        .array(rowId)
        .max(200)
        .refine((items) => new Set(items).size === items.length),
      evidence: z.enum([
        "unavailable",
        "insufficient",
        "limited",
        "sufficient",
      ]),
      recommended: z.enum(difficulty).optional(),
    }),
    z.strictObject({
      ...base,
      kind: z.literal("diagnostic-level"),
      level: levelNumber,
    }),
  ])
  .superRefine((row, ctx) => {
    const invalid = (message: string) =>
      ctx.addIssue({ code: "custom", message });
    if (
      tz.safeParse(row.zone).success &&
      row.day !== localDay(row.at, row.zone)
    )
      invalid("Mismatched local date");
    if (
      row.kind === "event" &&
      (row.action === "active-time") !== (row.milliseconds !== undefined)
    )
      invalid("Invalid activity duration");
    if (
      row.kind === "draft" &&
      (row.id !== "d:" + row.session.id ||
        row.sessionId !== row.session.id ||
        row.index >= row.session.entries.length ||
        (row.session.review &&
          row.session.review.length !== row.session.entries.length) ||
        row.active !== (row.session.state === "active"))
    )
      invalid("Invalid session draft key");
    if (
      row.kind === "session" &&
      (row.id !== "s:" + row.sessionId ||
        row.lastActivity < row.started ||
        (row.ended !== undefined && row.ended < row.lastActivity))
    )
      invalid("Invalid session timing");
    if (
      row.kind === "attempt" &&
      (row.id !== attemptId(row.sessionId, row.ordinal) ||
        (row.ordinal >= 20 && !row.assessment))
    )
      invalid("Invalid attempt identifier");
    if (
      (row.kind === "attempt" || row.kind === "evaluation") &&
      !sameRevision(row.content, row.result.question)
    )
      invalid("Mismatched evaluation question");
    if (row.kind === "profile" && row.id !== "profile:" + row.profileId)
      invalid("Invalid profile");
    if (row.kind === "evaluation" && !uuid.safeParse(row.id).success)
      invalid("Invalid evaluation ID");
    if (row.kind === "event" && !uuid.safeParse(row.id).success)
      invalid("Invalid event ID");
    if (row.kind === "goal" && row.from > row.to)
      invalid("Invalid goal period");
    if (row.kind === "review-item" && row.id !== "rv:" + row.sourceAttempt)
      invalid("Invalid review item key");
    if (
      (row.kind === "review-item" || row.kind === "review-card") &&
      (row.created > row.at ||
        (row.resetAt !== undefined && row.resetAt > row.at))
    )
      invalid("Invalid review timestamps");
    if (
      row.kind === "review-card" &&
      (row.id === row.linked || row.decks.includes(row.id))
    )
      invalid("Invalid card linkage");
    if (
      row.kind === "review-event" &&
      (!uuid.safeParse(row.id).success ||
        row.resulting.lastReviewedAt !== row.at ||
        row.resulting.reviewCount !== row.previous.reviewCount + 1)
    )
      invalid("Invalid review event identity or count");
    if (row.kind === "review-settings" && row.id !== "review-settings")
      invalid("Invalid review settings key");
    if (row.kind === "study-plan" && !uuid.safeParse(row.id).success)
      invalid("Invalid study plan key");
    if (
      row.kind === "learning-path" &&
      (!row.id.startsWith("kp:") || !uuid.safeParse(row.id.slice(3)).success)
    )
      invalid("Invalid learning path key");
    if (
      row.kind === "learning-path-revision" &&
      (!row.path.startsWith("kp:") ||
        !uuid.safeParse(row.path.slice(3)).success ||
        row.id !== row.path + ":" + row.version)
    )
      invalid("Invalid learning path revision key");
    if (row.kind === "learning-path" || row.kind === "learning-path-revision") {
      for (const list of [row.steps, row.reported, row.hidden])
        if (
          new Set(list.map(({ id, revision }) => id + "@" + revision)).size !==
          list.length
        )
          invalid("A learning path contains duplicate references");
    }
    if (
      row.kind === "plan-event" &&
      (row.resulting !== row.previous + 1 || !uuid.safeParse(row.id).success)
    )
      invalid("Invalid plan revision");
    if (
      row.kind === "exam-session" &&
      (row.id !== "exam:" + row.sessionId ||
        row.position >= row.entries.length ||
        row.clock.at < row.started ||
        row.sectionStart > row.clock.elapsed ||
        (row.phase === "active") !== (row.submitted === undefined) ||
        (row.phase === "active") !== !row.reason ||
        row.blueprint.disclosure === "protected" ||
        row.entries.length > row.blueprint.count ||
        row.entries.some(
          (item) =>
            !row.blueprint.sections.some(({ id }) => id === item.section),
        ) ||
        new Set(row.entries.map(({ signature }) => signature)).size !==
          row.entries.length)
    )
      invalid("Invalid examination session");
    if (row.kind === "exam-result" && row.id !== "er:" + row.sessionId)
      invalid("Invalid examination result");
    if (
      row.kind === "diagnostic-level" &&
      (!row.context.discipline || row.id !== "level:" + row.context.discipline)
    )
      invalid("Invalid diagnostic level key");
    if (
      row.kind === "review-run" &&
      (row.id !== "review-run" ||
        row.position > row.cards.length ||
        (row.active && row.position === row.cards.length))
    )
      invalid("Invalid review session");
  });

export type Row = z.output<typeof rows>;
export type Kind = Row["kind"];
export type RecordOf<K extends Kind> = Extract<Row, { kind: K }>;
export type ReviewItem = RecordOf<"review-item"> | RecordOf<"review-card">;
export const sameRevision = (
  a: z.output<typeof key>,
  b: z.output<typeof key>,
) => a.id === b.id && a.revision === b.revision;
export const attemptId = (session: string, ordinal: number) =>
  "a:" + session + ":" + ordinal;
export type Stamp = {
  schemaVersion: 1;
  revision: number;
  at: number;
  day: string;
  zone: string;
  context: Context;
};
export function stamp(
  context: Context = {},
  at = Date.now(),
  zone = clockZone(),
  rev = 1,
): Stamp {
  return {
    schemaVersion: 1,
    revision: rev,
    at,
    zone,
    day: localDay(at, zone),
    context,
  };
}
