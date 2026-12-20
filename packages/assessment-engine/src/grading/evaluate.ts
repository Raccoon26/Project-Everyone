import type {
  GradingExplanation,
  GradingPolicy,
} from "../../../content-schema/src/grading.ts";
import type { ContentKey } from "../../../content-schema/src/model.ts";
import {
  gradingEvaluator as evaluator,
  sameKey,
  type Entry,
  type Prompt,
  type ReplayKey,
  type Rule,
  type Scope,
  type Session,
} from "../contracts.ts";
import { generate } from "../generate.ts";
import { compare, type Detail, type ModelAnswer } from "./evaluators.ts";

export type EvaluationStatus =
  | "CORRECT"
  | "INCORRECT"
  | "PARTIALLY_CORRECT"
  | "UNANSWERED"
  | "INVALID_RESPONSE"
  | "DEFERRED"
  | "MANUAL_REVIEW_REQUIRED"
  | "UNAVAILABLE"
  | "EVALUATION_ERROR";
export type GradingContext = {
  scope: Scope;
  asOf: string;
  curriculum?: ContentKey;
  exam?: ContentKey;
  year?: number;
};
export type GradingBundle = {
  question: ContentKey;
  answer: ContentKey;
  model: ModelAnswer;
  prompt: Omit<Prompt, "prompt">;
  policies: {
    key: ContentKey;
    title: string;
    context: Omit<GradingContext, "asOf">;
    policy: GradingPolicy;
    rubric?: ContentKey;
  }[];
};
export type Feedback = {
  question: ContentKey;
  answer: ContentKey;
  explanation: ContentKey;
  translation?: ContentKey;
  rubricTranslation?: ContentKey;
  locale: string;
  content: GradingExplanation;
  rubric?: {
    key: ContentKey;
    criteria: { label: string; weight: number; description?: string }[];
  };
  media?: string;
};
export type GradingResult = {
  status: EvaluationStatus;
  reason: string;
  question: ContentKey;
  evaluator: typeof evaluator;
  score?: { earned: number; maximum: number };
  answer?: ContentKey;
  policy?: ContentKey;
  rubric?: ContentKey;
  policyMaximum?: number;
  replay?: ReplayKey;
  details?: Detail[];
  generatedFeedback?: { answer: string; reasoning: string };
  assisted: boolean;
};

const optionalKey = (a?: ContentKey, b?: ContentKey) =>
  a && b ? sameKey(a, b) : !a && !b;
const sameScope = (a: Scope, b: Scope) =>
  a.kind === b.kind &&
  (a.kind === "international" ||
    (b.kind !== "international" &&
      a.country === b.country &&
      (a.kind !== "subdivision" ||
        (b.kind === "subdivision" && a.subdivision === b.subdivision))));
const isDate = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const date = new Date(value + "T00:00:00.000Z");
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
};
const matching = (
  approved: GradingBundle["policies"][number],
  context: GradingContext,
) =>
  sameScope(approved.context.scope, context.scope) &&
  optionalKey(approved.context.curriculum, context.curriculum) &&
  optionalKey(approved.context.exam, context.exam) &&
  approved.context.year === context.year &&
  approved.policy.effectiveOn <= context.asOf &&
  (!approved.policy.endsBefore || context.asOf < approved.policy.endsBefore);

function equivalentReplay(a: ReplayKey, b: ReplayKey) {
  return (
    sameKey(a.rule, b.rule) &&
    a.module === b.module &&
    a.moduleVersion === b.moduleVersion &&
    a.locale === b.locale &&
    a.seed === b.seed &&
    a.parameterFingerprint === b.parameterFingerprint &&
    a.instanceId === b.instanceId &&
    (!b.questionSignature || a.questionSignature === b.questionSignature)
  );
}

type GradeInput = {
  session: Session;
  position: number;
  assisted?: boolean;
  mode: "submitted" | "study";
} & (
  | {
      kind: "fixed";
      prompt: Prompt;
      bundle: GradingBundle;
      context: GradingContext;
    }
  | { kind: "generated"; rule: Rule }
);

function hasResponse(entry: Entry) {
  const response = entry.response;
  if (!response) return false;
  switch (response.kind) {
    case "text":
      return (
        typeof response.value !== "string" || Boolean(response.value.trim())
      );
    case "choice":
      return !Array.isArray(response.ids) || response.ids.length > 0;
    case "cells":
      return (
        !response.values ||
        Object.values(response.values).some(
          (value) => typeof value !== "string" || Boolean(value.trim()),
        )
      );
    default:
      return true;
  }
}

export async function evaluate(input: GradeInput): Promise<GradingResult> {
  const { session, position, mode } = input;
  const entry = session.entries[position];
  if (!entry) throw new RangeError("Unknown question position");
  const base = {
    question: entry.key,
    evaluator,
    assisted: Boolean(input.assisted) || mode === "study",
    replay: entry.replay,
  };
  const unavailable = (reason: string): GradingResult => ({
    ...base,
    status: "UNAVAILABLE",
    reason,
  });
  if (
    session.version !== 1 ||
    (mode === "submitted"
      ? session.state !== "submitted"
      : session.state !== "active")
  )
    return unavailable("session-state");
  try {
    let prompt: Prompt, model: ModelAnswer, policy: GradingPolicy;
    let references: Pick<
      GradingResult,
      "answer" | "policy" | "rubric" | "generatedFeedback"
    >;
    if (input.kind === "fixed") {
      const { bundle, context } = input;
      prompt = input.prompt;
      if (
        entry.replay ||
        !sameKey(bundle.question, entry.key) ||
        !sameKey(prompt.key, entry.key) ||
        !isDate(context.asOf)
      )
        return unavailable("revision-mismatch");
      const matches = bundle.policies.filter((candidate) =>
        matching(candidate, context),
      );
      if (matches.length !== 1) return unavailable("policy-unavailable");
      const approved = matches[0]!;
      policy = approved.policy;
      if (
        policy.version !== 1 ||
        policy.reveal === "protected" ||
        (mode === "study" && policy.reveal !== "study")
      )
        return unavailable("reveal-policy");
      references = {
        answer: bundle.answer,
        policy: approved.key,
        rubric: approved.rubric,
      };
      model = bundle.model;
    } else {
      if (
        !entry.replay ||
        !sameKey(input.rule.key, entry.key) ||
        !Number.isInteger(entry.replay.seed) ||
        entry.replay.seed < 0 ||
        entry.replay.seed > 0xffffffff
      )
        return unavailable("replay-mismatch");
      const regenerated = await generate(input.rule, entry.replay.seed);
      if (!equivalentReplay(entry.replay, regenerated.replay))
        return unavailable("replay-mismatch");
      prompt = regenerated.prompt;
      const { answer, reasoning } = regenerated.verification;
      model = {
        response: answer,
        choices: prompt.type === "choice" ? [answer] : undefined,
      };
      policy = {
        version: 1,
        effectiveOn: "2026-01-01",
        maximum: 1,
        reveal: "study",
        rule:
          prompt.type === "choice"
            ? { kind: "choice" }
            : {
                kind: "numeric",
                decimal: "dot",
                format:
                  input.rule.data.module === "fraction-sum"
                    ? "reduced-fraction"
                    : "number",
                ...(input.rule.data.module === "constant-speed"
                  ? {
                      unit: {
                        expected: "m/s",
                        required: false,
                        convert: true,
                      } as const,
                    }
                  : {}),
              },
      };
      references = { generatedFeedback: { answer, reasoning } };
    }
    const result = { ...base, ...references, policyMaximum: policy.maximum };
    if (
      prompt.choices &&
      (entry.choiceOrder.length !== prompt.choices.length ||
        new Set(entry.choiceOrder).size !== entry.choiceOrder.length ||
        entry.choiceOrder.some(
          (id) => !prompt.choices!.some((choice) => choice.id === id),
        ))
    )
      return { ...result, status: "INVALID_RESPONSE", reason: "choice-order" };
    if (!hasResponse(entry))
      return {
        ...result,
        status: "UNANSWERED",
        reason: "no-response",
        score:
          policy.rule.kind === "manual"
            ? undefined
            : { earned: 0, maximum: policy.maximum },
      };
    const output = compare(
      prompt,
      entry.response!,
      model,
      policy.rule,
      policy.maximum,
      entry.choiceOrder,
    );
    if ("state" in output)
      return { ...result, status: output.state, reason: output.reason };
    const { earned, reason, details } = output;
    if (!Number.isFinite(earned) || earned < 0 || earned > policy.maximum)
      throw new Error("Evaluator returned invalid points");
    return {
      ...result,
      status:
        earned === policy.maximum
          ? "CORRECT"
          : earned === 0
            ? "INCORRECT"
            : "PARTIALLY_CORRECT",
      reason,
      score: { earned, maximum: policy.maximum },
      details,
    };
  } catch {
    return { ...base, status: "EVALUATION_ERROR", reason: "evaluation-failed" };
  }
}

export type EvaluationEvent = {
  version: 1;
  id: string;
  prior?: string;
  sessionId: string;
  response?: Entry["response"];
  at: string;
  result: GradingResult;
};
export function evaluationEvent(
  session: Session,
  position: number,
  result: GradingResult,
  prior?: EvaluationEvent,
): EvaluationEvent {
  const entry = session.entries[position];
  if (
    session.state !== "submitted" ||
    !entry ||
    !sameKey(entry.key, result.question) ||
    (prior &&
      (prior.sessionId !== session.id ||
        !sameKey(prior.result.question, result.question) ||
        Boolean(prior.result.replay) !== Boolean(result.replay) ||
        (prior.result.replay &&
          !equivalentReplay(prior.result.replay, result.replay!))))
  )
    throw new Error("Evaluation event identity mismatch");
  return structuredClone({
    version: 1,
    id: crypto.randomUUID(),
    prior: prior?.id,
    sessionId: session.id,
    response: entry.response,
    at: new Date().toISOString(),
    result,
  });
}
