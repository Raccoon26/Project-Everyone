import type { ContentKey } from "../../content-schema/src/model.ts";
import type {
  GeneratorDetails,
  QuestionDetails,
  QuestionType,
} from "../../content-schema/src/questions.ts";

export type Option = { id: string; text: string };
export type Scope =
  | { kind: "international" }
  | { kind: "country"; country: string }
  | { kind: "subdivision"; country: string; subdivision: string };
export type Facets = {
  disciplines: string[];
  topics: ContentKey[];
  concepts?: ContentKey[];
  objectives?: ContentKey[];
  prerequisites?: ContentKey[];
  courses: ContentKey[];
  units: ContentKey[];
  curricula: ContentKey[];
  exams: ContentKey[];
  scope: Scope;
  locale: string;
  level: number;
  difficulty: QuestionDetails["difficulty"];
  type: QuestionType;
};
export type ReplayKey = {
  rule: ContentKey;
  module: string;
  moduleVersion: number;
  locale: string;
  seed: number;
  parameterFingerprint: string;
  instanceId: string;
  questionSignature?: string;
};
export type Rule = {
  key: ContentKey;
  data: GeneratorDetails;
  title: string;
  facets: Facets;
};
export type Locator = { path: string; sha256: string; bytes: number };
export type AssessmentPolicyScope = {
  key: ContentKey;
  scope: Scope;
  curriculum?: ContentKey;
  exam?: ContentKey;
  year?: number;
};
export type QuestionRow = {
  key: ContentKey;
  title: string;
  facets: Facets;
  signature: string;
  stimulus?: ContentKey;
  assessmentFragment?: Locator;
  stimulusFragment?: Locator;
  assessmentPolicies?: AssessmentPolicyScope[];
  misconceptions?: string[];
  translations?: string[];
  fragment?: Locator;
  gradingAssets?: {
    bundle: Locator;
    feedback: Locator;
    feedbackVariants?: Record<
      string,
      { file: Locator; translation: ContentKey }
    >;
    hints?: Locator;
    study: boolean;
    alternatives?: { label: string; key: ContentKey }[];
  };
};
export type Selection = {
  discipline?: string;
  topic?: string;
  course?: string;
  unit?: string;
  curriculum?: string;
  exam?: string;
  locale?: string;
  country?: string;
  subdivision?: string;
  level?: number;
  difficulty?: QuestionDetails["difficulty"];
  type?: QuestionType;
  mode: "fixed" | "generated" | "mixed";
  count: number;
  seed: number;
  shuffle: boolean;
};
export type Prompt = {
  key: ContentKey;
  translation?: ContentKey;
  type: QuestionType;
  locale: string;
  title: string;
  prompt: string;
  format?: "text" | "markdown";
  choices?: Option[];
  fields?: Option[];
  categories?: Option[];
  unitLabel?: string;
  targetLocale?: string;
  supportLocale?: string;
  grading?: ContentKey;
};
export type Response =
  | { kind: "choice"; ids: string[] }
  | { kind: "text"; value: string }
  | { kind: "cells"; values: Record<string, string> };
export type ResponseState = "unanswered" | "partial" | "answered";
export type Entry = {
  key: ContentKey;
  translation?: ContentKey;
  replay?: ReplayKey;
  choiceOrder: string[];
  responseState: ResponseState;
  response?: Response;
  grading?: ContentKey;
};
export type Session = {
  id: string;
  version: 1;
  selection: Selection;
  entries: Entry[];
  state: "active" | "submitted";
  review?: { item: string; mode: "same" | "related" | "variant" }[];
};
export type EvaluationRequest = {
  sessionId: string;
  assessmentVersion: 1;
  question: ContentKey;
  answer?: ContentKey;
  response: Response;
  choiceOrder: string[];
  replay?: ReplayKey;
  policy?: ContentKey;
  rubric?: ContentKey;
  evaluator?: { id: string; version: number };
  scope: Scope;
  curriculum?: ContentKey;
  exam?: ContentKey;
  maximumScore?: number;
  partialCredit?: boolean;
};
export type EvaluationOutcome =
  | { state: "unavailable" | "deferred"; reason: string }
  | {
      state: "scored";
      earned: number;
      maximum: number;
      explanation?: ContentKey;
      reassessment?: ContentKey;
    };

export const sameKey = (left: ContentKey, right: ContentKey) =>
  left.id === right.id && left.revision === right.revision;
export const keyText = ({ id, revision }: ContentKey) => id + "@" + revision;

export type IndexPage = {
  fixed: QuestionRow[];
  rules: Rule[];
  labels: Record<string, string>;
};
export type BankCatalog = {
  version: 1;
  release: string;
  asOf?: string;
  disciplines: { id: string; title: string }[];
  indices: Record<
    string,
    { pages: number; directories: Locator[]; first?: Locator }
  >;
  reviewLookup?: { through: string; file: Locator }[];
};

export const gradingEvaluator = { id: "dev08-grading", version: 1 } as const;
