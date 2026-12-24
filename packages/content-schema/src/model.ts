import { gradingCells, gradingExplanation, gradingPolicy } from "./grading.ts";
import { z } from "zod";
import {
  choiceAnswer,
  generatorDetails,
  questionDetails,
  questionTypes,
} from "./questions.ts";
import { audioFile, chart, drawing, rasterFile, timeline } from "./media.ts";
import { labConfiguration, labLesson } from "./laboratory.ts";
import {
  curriculumDetails,
  examDetails,
  levelAlignment,
} from "./curriculum.ts";

export const contentId = z
  .string()
  .regex(/^[a-z][a-z0-9-]*:[a-z0-9][a-z0-9-]{0,95}$/);
export const revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
export const key = z.strictObject({ id: contentId, revision });
export type ContentKey = z.infer<typeof key>;
export const identity = ({ id, revision }: ContentKey) => id + "@" + revision;
export const date = z.iso.date();
export const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const releaseId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);

export const text = z
  .string()
  .min(1)
  .max(120_000)
  .refine(
    (value) =>
      value.trim().length > 0 &&
      !/<\/?[a-z][^<>]*>|<!--|<!doctype/i.test(value),
    "Use plain text or Markdown without raw HTML",
  );
const short = text.refine(
  (value) => value.length <= 400,
  "Keep the label under 400 characters",
);
// Geometry, revision and rights stay with the exact linked diagram.
export const questionDrawing = z.strictObject({
  source: key,
  caption: short,
  alt: short,
  description: text,
  scaleNote: short,
  labels: z.array(short).min(1).max(80),
});
const countryNames = new Intl.DisplayNames(["en"], {
  type: "region",
  fallback: "none",
});
export const countryCode = z
  .string()
  .regex(/^[A-Z]{2}$/)
  .refine(
    (code) =>
      /^[A-Z]{2}$/.test(code) &&
      code !== "ZZ" &&
      countryNames.of(code) !== undefined,
    "Use a recognized country code",
  );
const subdivisionCode = z.string().regex(/^[A-Z]{2}-[A-Z0-9]{1,3}$/);
export const localeCode = z
  .string()
  .max(64)
  .refine((value) => {
    try {
      const parsed = new Intl.Locale(value);
      return parsed.baseName === value;
    } catch {
      return false;
    }
  }, "Use a canonical BCP 47 language tag without extensions");
export const httpsUrl = z
  .string()
  .max(2_048)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        url.protocol === "https:" &&
        !url.username &&
        !url.password &&
        !/\s/.test(value)
      );
    } catch {
      return false;
    }
  }, "Use an absolute HTTPS URL without credentials");

const regionScope = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("international") }),
  z.strictObject({ kind: z.literal("country"), country: countryCode }),
  z.strictObject({
    kind: z.literal("subdivision"),
    country: countryCode,
    subdivision: subdivisionCode,
  }),
]);
export const localePolicy = z.strictObject({
  locales: z.array(localeCode).min(1),
  countries: z.array(countryCode),
  subdivisions: z.array(
    z.strictObject({
      code: subdivisionCode,
      parent: z.union([countryCode, subdivisionCode]),
    }),
  ),
});
export const languagePreferences = z.strictObject({
  displayLocale: localeCode,
  explanationLocale: localeCode,
  targetLocale: localeCode.optional(),
  supportLocale: localeCode.optional(),
});
const level = z.number().int().min(0).max(9);
const optionalDates = z.strictObject({
  asOf: date,
  effectiveOn: date,
  endsBefore: date.optional(),
  reviewedOn: date,
  reviewBy: date,
});

type Rule = { targets: readonly string[]; min: number; max: number };
const ref = (targets: string[], min = 0, max = Infinity): Rule => ({
  targets,
  min,
  max,
});
function contract(fields: z.ZodRawShape, roles: Record<string, Rule> = {}) {
  return { schema: z.strictObject(fields), roles };
}
const discipline = ref(["discipline"], 1, 1);
const concept = ref(["concept"]);
const media = ref([
  "image",
  "audio",
  "diagram",
  "chart",
  "map",
  "mediaReference",
]);
const explanatory = ref([
  "explanation",
  "definition",
  "proof",
  "derivation",
  "example",
  "summary",
  "reference",
  "learningResource",
  "glossary",
  "regionalContent",
]);
const knowledgeTargets = [
  "discipline",
  "topic",
  "course",
  "unit",
  "concept",
  "learningObjective",
  "curriculum",
  "curriculumMapping",
  "levelFramework",
  "exam",
  "examFramework",
  "definition",
  "explanation",
  "proof",
  "derivation",
  "example",
  "summary",
  "glossary",
  "question",
  "assessment",
  "experiment",
  "learningResource",
  "regionalContent",
  "reference",
];
const relationConditions = {
  reason: short,
  pathway: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{0,63}$/u)
    .optional(),
  effectiveFrom: date.optional(),
  effectiveUntil: date.optional(),
};
export const explanationLevels = ["easy", "standard", "expert"] as const;
const segment = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const prose = {
  body: text,
  format: z.enum(["text", "markdown"]).optional(),
  segment: segment.optional(),
};
const illustration = {
  alt: short,
  locator: httpsUrl.optional(),
  caption: short.optional(),
};
const listing = {
  intro: short,
  level,
  objectives: z.array(short),
  prerequisites: z.array(short),
  outline: z.array(short),
  aliases: z.array(short),
};

export const models = {
  discipline: contract(
    { intro: short },
    {
      parent: ref(["discipline"], 0, 1),
      relatedDiscipline: ref(["discipline"]),
    },
  ),
  topic: contract(
    { intro: short },
    { subject: discipline, parent: ref(["topic"], 0, 1), concept },
  ),
  course: contract(listing, {
    subject: discipline,
    topic: ref(["topic"], 0, 1),
    units: ref(["unit"]),
    prerequisites: ref(["concept", "course"]),
  }),
  unit: contract(
    { summary: short, level: level.optional() },
    {
      parent: ref(["unit"], 0, 1),
      concept,
      objective: ref(["learningObjective"]),
      material: explanatory,
      question: ref(["question"]),
      prerequisite: ref(["concept", "prerequisite"]),
      related: concept,
      experiment: ref(["experiment"]),
      media,
    },
  ),
  concept: contract(
    { summary: short, level: level.optional() },
    {
      prerequisite: concept,
      related: concept,
      material: explanatory,
      objective: ref(["learningObjective"]),
    },
  ),
  learningObjective: contract({ outcome: short }, { concept }),
  prerequisite: contract(
    {
      ...relationConditions,
      requirement: z.enum(["required", "recommended"]).optional(),
      anyOf: relationConditions.pathway,
    },
    {
      from: ref(["concept", "unit", "course"], 1, 1),
      requires: ref(["concept", "unit", "course"], 1, 1),
      curriculum: ref(["curriculum"], 0, 1),
    },
  ),
  knowledgeRelation: contract(
    {
      ...relationConditions,
      relation: z.enum([
        "shared",
        "related",
        "application",
        "alternative",
        "example",
        "proof",
        "resource",
      ]),
    },
    {
      from: ref(knowledgeTargets, 1, 1),
      to: ref(knowledgeTargets, 1, 1),
      curriculum: ref(["curriculum"], 0, 1),
    },
  ),
  relatedConcept: contract(
    { reason: short },
    { concept: ref(["concept"], 2, 2) },
  ),
  levelFramework: contract({
    code: short,
    system: z.enum([
      "common",
      "grade",
      "national",
      "university",
      "JLPT",
      "TOPIK",
      "CEFR",
      "entrance",
      "qualification",
      "other",
    ]),
    levels: z.array(z.strictObject({ code: short, label: short })).min(1),
  }),
  curriculum: contract(
    {
      authority: short,
      year: z.number().int().min(1000).max(9999),
      education: curriculumDetails.optional(),
    },
    {
      framework: ref(["levelFramework"], 1, 1),
      mapping: ref(["curriculumMapping"]),
      replaces: ref(["curriculum"], 0, 1),
    },
  ),
  curriculumMapping: contract(
    {
      levelCode: short,
      order: z.number().int().nonnegative(),
      alignment: levelAlignment.optional(),
    },
    {
      framework: ref(["levelFramework"], 1, 1),
      sequence: ref(["unit", "concept"], 1),
      objective: ref(["learningObjective"]),
    },
  ),
  explanation: contract(
    {
      ...prose,
      level: z.enum(explanationLevels).optional(),
      role: z.enum(["theory", "application", "note", "caution"]).optional(),
    },
    { concept, media },
  ),
  definition: contract(prose, { concept: ref(["concept"], 1, 1) }),
  proof: contract(prose, {
    concept: ref(["concept"], 1, 1),
    prerequisite: concept,
  }),
  derivation: contract(prose, { concept }),
  example: contract(
    { ...prose, role: z.literal("application").optional() },
    {
      concept,
      media,
      solution: ref(["answerExplanation"], 0, 1),
      alternativeSolution: ref(["answerExplanation"]),
    },
  ),
  summary: contract(prose, { concept }),
  glossary: contract({ term: short, definition: text }, { concept }),
  reference: contract({ note: short, locator: httpsUrl }, { concept }),
  learningResource: contract(
    { description: short, locator: httpsUrl.optional() },
    { media, material: explanatory },
  ),
  question: contract(
    {
      prompt: text,
      type: z.enum(questionTypes),
      format: z.enum(["text", "markdown"]).optional(),
      practice: questionDetails.optional(),
      options: z.array(short).optional(),
    },
    {
      topic: ref(["topic"]),
      course: ref(["course"]),
      unit: ref(["unit"]),
      objective: ref(["learningObjective"]),
      prerequisite: ref(["concept", "prerequisite"]),
      curriculum: ref(["curriculum"]),
      exam: ref(["exam", "examFramework"]),
      stimulus: ref(["questionStimulus"], 0, 1),
      generator: ref(["questionGenerator"], 0, 1),
      solution: ref(["answerExplanation"], 0, 1),
      alternativeSolution: ref(["answerExplanation"]),
      misconception: ref(["answerExplanation"]),
      concept,
      answer: ref(["answer"]),
      hint: ref(["hint"]),
      grading: ref(["gradingContract"], 0, 1),
      gradingAlternative: ref(["gradingContract"]),
      media,
    },
  ),
  questionStimulus: contract(prose, { media }),
  questionGenerator: contract(generatorDetails.shape, {
    topic: ref(["topic"]),
    course: ref(["course"]),
    unit: ref(["unit"]),
    concept,
    curriculum: ref(["curriculum"]),
    exam: ref(["exam", "examFramework"]),
  }),
  answer: contract(
    {
      response: text,
      choices: choiceAnswer.optional(),
      accepted: z.array(short).max(16).optional(),
      cells: gradingCells.optional(),
    },
    { explanation: ref(["answerExplanation"], 0, 1), media },
  ),
  answerExplanation: contract(
    { ...prose, feedback: gradingExplanation.optional() },
    { media },
  ),
  hint: contract(
    {
      clue: text,
      order: z.number().int().nonnegative(),
      beforeSubmit: z.boolean().optional(),
    },
    { media },
  ),
  assessment: contract(
    { version: revision, instructions: text },
    { question: ref(["question"], 1), rubric: ref(["rubric"], 0, 1) },
  ),
  rubric: contract({
    criteria: z
      .array(
        z.strictObject({
          label: short,
          weight: z.number().positive(),
          description: short.optional(),
        }),
      )
      .min(1),
  }),
  gradingContract: contract(
    {
      engine: z.enum(["exact", "numeric-tolerance", "symbolic", "manual"]),
      tolerance: z.number().nonnegative().optional(),
      policy: gradingPolicy.optional(),
    },
    {
      rubric: ref(["rubric"], 0, 1),
      curriculum: ref(["curriculum"], 0, 1),
      exam: ref(["exam", "examFramework"], 0, 1),
    },
  ),
  exam: contract(
    {
      durationMinutes: z.number().int().positive(),
      period: short,
      education: examDetails.optional(),
    },
    {
      assessment: ref(["assessment"], 1),
      framework: ref(["examFramework"], 1, 1),
      curriculum: ref(["curriculum"]),
      concept,
      policy: ref(["gradingContract"]),
    },
  ),
  examFramework: contract(
    { authority: short, code: short },
    { levelFramework: ref(["levelFramework"], 1, 1) },
  ),
  experiment: contract(
    { objective: short, description: text, laboratory: labLesson.optional() },
    {
      module: ref(["experimentModule"], 1, 1),
      configuration: ref(["simulationConfiguration"], 0, 1),
      course: ref(["course"]),
      unit: ref(["unit"]),
      curriculum: ref(["curriculum"]),
      question: ref(["question"]),
      example: ref(["example"]),
      solution: ref(["answerExplanation"], 0, 1),
      concept,
      media,
    },
  ),
  experimentModule: contract({
    moduleKey: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
    contractVersion: revision,
    description: short,
  }),
  simulationConfiguration: contract(
    {
      parameters: z.record(
        z.string().regex(/^[a-z][a-zA-Z0-9_]{0,63}$/),
        z.union([z.number(), z.boolean()]),
      ),
      laboratory: labConfiguration.optional(),
    },
    { module: ref(["experimentModule"], 1, 1) },
  ),
  image: contract({
    ...illustration,
    format: z.enum(["png", "jpeg", "webp", "avif"]),
    file: rasterFile.optional(),
    description: text.optional(),
  }),
  audio: contract({
    title: short,
    transcript: text,
    seconds: z.number().positive(),
    file: audioFile.optional(),
    dialect: short.optional(),
    locator: httpsUrl.optional(),
  }),
  diagram: contract({
    ...illustration,
    description: text,
    drawing: drawing.optional(),
    timeline: timeline.optional(),
  }),
  chart: contract({
    alt: short,
    caption: short.optional(),
    plot: chart.optional(),
    series: z
      .array(z.strictObject({ label: short, values: z.array(z.number()) }))
      .min(1),
  }),
  map: contract({
    ...illustration,
    regionLabel: short,
    description: text.optional(),
    drawing: drawing.optional(),
    asOf: date.optional(),
    coordinates: short.optional(),
  }),
  mediaReference: contract(
    {
      usage: short,
      placement: z.enum(["prompt", "choice", "hint", "solution"]).optional(),
    },
    { media: ref(["image", "audio", "diagram", "chart", "map"], 1, 1) },
  ),
  locale: contract({
    code: localeCode,
    name: short,
    direction: z.enum(["ltr", "rtl"]),
  }),
  translation: contract(
    {
      translatedTitle: short,
      ...prose,
      terminology: z.array(short).min(1),
      questionChoices: questionDetails.shape.choices,
      questionFields: questionDetails.shape.fields,
      questionCategories: questionDetails.shape.categories,
      questionDrawing: questionDrawing.optional(),
      questionTranslation: z
        .enum(["equivalent", "instruction-only"])
        .optional(),
      feedback: gradingExplanation.optional(),
      rubricLabels: z
        .array(z.strictObject({ label: short, description: short.optional() }))
        .min(1)
        .optional(),
    },
    {
      original: ref(
        [
          "discipline",
          "topic",
          "course",
          "unit",
          "concept",
          "explanation",
          "definition",
          "proof",
          "derivation",
          "example",
          "summary",
          "glossary",
          "learningResource",
          "question",
          "diagram",
          "questionStimulus",
          "answer",
          "answerExplanation",
          "hint",
          "rubric",
          "experiment",
          "curriculum",
          "exam",
          "regionalContent",
        ],
        1,
        1,
      ),
      terminology: ref(["localizedTerminology"]),
    },
  ),
  country: contract({ code: countryCode, name: short }),
  subdivision: contract(
    { code: subdivisionCode, name: short },
    { parent: ref(["country", "subdivision"], 1, 1) },
  ),
  jurisdiction: contract({ authority: short, code: short }),
  regionalContent: contract(
    {
      domain: z.enum([
        "law",
        "medicine",
        "tax",
        "finance",
        "education",
        "general",
      ]),
      instrument: short,
      body: text,
      dates: optionalDates,
    },
    { jurisdiction: ref(["jurisdiction"], 1, 1) },
  ),
  localizedTerminology: contract(
    { term: short, equivalent: short, note: short.optional() },
    { concept: ref(["concept"], 1, 1) },
  ),
} satisfies Record<string, { schema: z.ZodType; roles: Record<string, Rule> }>;

export type Kind = keyof typeof models;
export const kinds = Object.keys(models) as [Kind, ...Kind[]];
export const states = [
  "DRAFT",
  "IN_REVIEW",
  "CHANGES_REQUIRED",
  "APPROVED",
  "PUBLISHED",
  "DEPRECATED",
  "ARCHIVED",
  "WITHDRAWN",
] as const;
export const changes = [
  "initial",
  "typo",
  "wording",
  "translation",
  "explanation",
  "academic-correction",
  "answer-correction",
  "concept-change",
  "curriculum-revision",
  "legal-revision",
  "withdrawal",
] as const;

export const recordSchema = z.strictObject({
  ...key.shape,
  kind: z.enum(kinds),
  title: short,
  locale: localeCode,
  scope: regionScope,
  targetLocale: localeCode.optional(),
  supportLocale: localeCode.optional(),
  purpose: z.enum(["learning", "listing"]),
  origin: z.enum(["authored", "test"]),
  author: z.string().regex(/^[a-z0-9][a-z0-9-]{0,95}$/),
  state: z.enum(states),
  risk: z.enum(["standard", "high"]),
  createdOn: date,
  changedOn: date,
  change: z.enum(changes),
  reason: short,
  previous: key.optional(),
  impact: z.enum(["none", "relearn", "reassess"]),
  relearn: z.boolean(),
  disciplines: z.array(contentId),
  slug: z
    .string()
    .regex(
      /^[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:-[\p{L}\p{N}][\p{L}\p{N}\p{M}]*)*$/u,
    )
    .max(80)
    .optional(),
  visibility: z.enum(["listed", "draft", "archived"]).optional(),
  links: z.array(
    z.strictObject({ role: z.string().min(1).max(48), target: key }),
  ),
  data: z.record(z.string(), z.unknown()),
});
export type ContentRecord = z.infer<typeof recordSchema>;

export const sourceSchema = z.strictObject({
  id: contentId,
  target: key,
  type: z.enum(["official", "literature", "original", "dataset", "other"]),
  title: short,
  author: short,
  publisher: short,
  locator: z.union([httpsUrl, z.string().regex(/^(doi|isbn|urn):\S+$/)]),
  publishedOn: date,
  accessedOn: date,
});
export const licenseSchema = z.strictObject({
  id: contentId,
  name: short,
  status: z.enum(["verified", "pending"]),
  terms: httpsUrl.optional(),
});
export const rightsSchema = z.strictObject({
  id: contentId,
  target: key,
  sourceId: contentId,
  licenseId: contentId,
  holder: short,
  attribution: short,
  verified: z.boolean(),
  education: z.boolean(),
  modify: z.boolean(),
  redistribute: z.boolean(),
});
export const reviewTypes = [
  "accuracy",
  "sources",
  "rights",
  "accessibility",
  "risk",
  "translation",
  "terminology",
  "expert",
] as const;
const actor = z.strictObject({
  actor: z.string().regex(/^[a-z0-9][a-z0-9-]{0,95}$/),
  role: z.enum(["author", "reviewer", "expert", "publisher"]),
  origin: z.enum(["authored", "test"]),
});
export const reviewSchema = actor.extend({
  target: key,
  fingerprint: digest,
  type: z.enum(reviewTypes),
  on: date,
  evidence: short,
  outcome: z.enum(["passed", "changes-required"]),
});
export const approvalSchema = actor.extend({
  target: key,
  fingerprint: digest,
  on: date,
  expiresBefore: date.optional(),
  evidence: short,
});
export const tombstoneSchema = z.strictObject({
  id: contentId,
  revision: revision.optional(),
  on: date,
  reason: z.enum(["rights", "safety", "legal", "retired"]),
});
export const replacementSchema = z.strictObject({
  from: key,
  to: key,
  on: date,
});
export const aliasSchema = z.strictObject({
  from: z
    .string()
    .max(320)
    .regex(
      /^\/(subjects|courses)\/[\p{L}\p{N}\p{M}% -]+(?:\/[\p{L}\p{N}\p{M}% -]+)?\/$/u,
    ),
  to: contentId,
});
export const migrationSchema = z.strictObject({
  from: z.literal(1),
  to: z.literal(2),
  strategy: z.literal("preserve-identity-amend-status"),
});
export const releaseSchema = z.strictObject({
  id: releaseId,
  asOf: date,
  channel: z.enum(["public", "test"]),
  members: z.array(key).optional(),
});
export const historySchema = z
  .strictObject({
    eventId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,95}$/),
    contentId,
    contentRevision: revision,
    questionId: contentId.optional(),
    questionRevision: revision.optional(),
    assessmentVersion: revision.optional(),
    recordedAt: z.iso.datetime(),
  })
  .refine(
    (entry) => Boolean(entry.questionId) === Boolean(entry.questionRevision),
    "Question ID and revision are paired",
  );
export const correctionSchema = z.strictObject({
  eventId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,95}$/),
  originalEventId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,95}$/),
  target: key,
  recordedAt: z.iso.datetime(),
  reason: short,
  disposition: z.enum(["relearn", "reevaluated", "corrected"]),
});

export const registryHeader = localePolicy.extend({
  schemaVersion: z.literal(2),
  sources: z.array(sourceSchema).default([]),
  licenses: z.array(licenseSchema).default([]),
  rights: z.array(rightsSchema).default([]),
  reviews: z.array(reviewSchema).default([]),
  approvals: z.array(approvalSchema).default([]),
  tombstones: z.array(tombstoneSchema).default([]),
  replacements: z.array(replacementSchema).default([]),
  aliases: z.array(aliasSchema).default([]),
  migrations: z.array(migrationSchema).default([]),
  records: z.array(z.unknown()),
});
export type Registry = Omit<z.infer<typeof registryHeader>, "records"> & {
  records: ContentRecord[];
};

export const lifecycle: Record<
  ContentRecord["state"],
  readonly ContentRecord["state"][]
> = {
  DRAFT: ["IN_REVIEW", "WITHDRAWN"],
  IN_REVIEW: ["CHANGES_REQUIRED", "APPROVED", "WITHDRAWN"],
  CHANGES_REQUIRED: ["DRAFT", "IN_REVIEW", "WITHDRAWN"],
  APPROVED: ["PUBLISHED", "CHANGES_REQUIRED", "WITHDRAWN"],
  PUBLISHED: ["DEPRECATED", "WITHDRAWN"],
  DEPRECATED: ["ARCHIVED", "WITHDRAWN"],
  ARCHIVED: ["WITHDRAWN"],
  WITHDRAWN: [],
};
