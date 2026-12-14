import { summarize } from "../../packages/assessment-engine/src/grading/summary.ts";
import { describe, expect, it } from "vitest";
import type { GradingRule } from "../../packages/content-schema/src/grading.ts";
import type {
  Prompt,
  Response,
  Rule,
  Scope,
} from "../../packages/assessment-engine/src/contracts.ts";
import {
  evaluate,
  evaluationEvent,
  type GradingBundle,
  type GradingContext,
} from "../../packages/assessment-engine/src/grading/evaluate.ts";
import { generate } from "../../packages/assessment-engine/src/generate.ts";
import { startSession } from "../../packages/assessment-engine/src/session.ts";
import type { ModelAnswer } from "../../packages/assessment-engine/src/grading/evaluators.ts";

const question = { id: "question:sample", revision: 2 };
const policy = { id: "grading-contract:sample", revision: 2 };
const answer = { id: "answer:sample", revision: 3 };
const scope: Scope = { kind: "international" };
const context: GradingContext = { scope, asOf: "2026-06-01" };
const config = { mode: "fixed" as const, seed: 92, count: 1, shuffle: true };
const text = (value: string): Response => ({ kind: "text", value });
const ids = (...values: string[]): Response => ({
  kind: "choice",
  ids: values,
});
const cells = (values: Record<string, string>): Response => ({
  kind: "cells",
  values,
});
const options = (...values: string[]) => values.map((id) => ({ id, text: id }));
const numeric = { kind: "numeric", decimal: "dot" } as const;
const literal = {
  kind: "text",
  normalization: "NFC",
  trim: true,
  ignorePunctuation: false,
  ignoreCase: false,
} as const;

function setup(
  rule: GradingRule,
  model: ModelAnswer,
  response?: Response,
  extra?: Partial<Prompt>,
) {
  const prompt: Prompt = {
    key: question,
    title: "Fixture",
    prompt: "Fixture question",
    type:
      rule.kind === "manual"
        ? "proof"
        : rule.kind === "cells"
          ? "matrix"
          : rule.kind,
    locale: "en",
    ...extra,
  };
  const session = startSession(config, [{ prompt }]);
  session.entries[0]!.response = response;
  session.entries[0]!.responseState = response ? "answered" : "unanswered";
  session.state = "submitted";
  const bundle: GradingBundle = {
    question,
    answer,
    prompt,
    model,
    policies: [
      {
        key: policy,
        title: "Fixture policy",
        context: { scope },
        policy: {
          version: 1,
          rule,
          maximum: 6,
          effectiveOn: "2026-01-01",
          endsBefore: "2027-01-01",
          reveal: "study",
        },
      },
    ],
  };
  return {
    kind: "fixed" as const,
    mode: "submitted" as const,
    session,
    position: 0,
    prompt,
    bundle,
    context,
  };
}

describe("fixed grading", () => {
  it("matches stable IDs and protects active, expired and restricted revisions", async () => {
    const input = setup(
      { kind: "choice" },
      { response: "One", choices: ["a"] },
      ids("a"),
      { choices: options("a", "b") },
    );
    expect(await evaluate(input)).toMatchObject({
      status: "CORRECT",
      score: { earned: 6, maximum: 6 },
      question,
      answer,
      policy,
    });
    expect(
      await evaluate({ ...input, context: { ...context, asOf: "2027-01-01" } }),
    ).toMatchObject({ status: "UNAVAILABLE", reason: "policy-unavailable" });
    expect(
      await evaluate({
        ...input,
        bundle: { ...input.bundle, question: { ...question, revision: 1 } },
      }),
    ).toMatchObject({ status: "UNAVAILABLE", reason: "revision-mismatch" });
    input.session.state = "active";
    expect(await evaluate(input)).toMatchObject({
      status: "UNAVAILABLE",
      reason: "session-state",
    });
    expect(await evaluate({ ...input, mode: "study" })).toMatchObject({
      status: "CORRECT",
      assisted: true,
    });
    input.bundle.policies[0]!.policy.reveal = "protected";
    expect(await evaluate({ ...input, mode: "study" })).toMatchObject({
      status: "UNAVAILABLE",
      reason: "reveal-policy",
    });
  });

  it("checks all selected IDs, applies explicit missing and extra rules, and rejects duplicates", async () => {
    const rule = {
      kind: "multiple",
      method: "proportional",
      penalty: 1,
    } as const;
    const model = { response: "a and b", choices: ["a", "b"] };
    const extra = { choices: options("a", "b", "c") };
    const check = (r: Response, chosenrule: GradingRule = rule) =>
      evaluate(setup(chosenrule, model, r, extra));
    expect(await check(ids("b", "a"))).toHaveProperty("status", "CORRECT");
    expect(await check(ids("a"))).toMatchObject({
      status: "PARTIALLY_CORRECT",
      score: { earned: 3 },
      details: [
        { id: "a", state: "correct" },
        { id: "b", state: "missing" },
      ],
    });
    expect(await check(ids("a", "c"))).toMatchObject({
      status: "INCORRECT",
      score: { earned: 0 },
    });
    expect(
      await check(ids("a", "b", "c"), { ...rule, penalty: 0 }),
    ).toHaveProperty("status", "PARTIALLY_CORRECT");
    expect(await check(ids("a"), { ...rule, required: ["b"] })).toHaveProperty(
      "status",
      "INCORRECT",
    );
    expect(await check(ids("b", "b"))).toHaveProperty(
      "status",
      "INVALID_RESPONSE",
    );
    expect(await check(ids("bogus"))).toHaveProperty(
      "status",
      "INVALID_RESPONSE",
    );
  });

  it("does not infer a local policy from UI language and binds each revision and period", async () => {
    const model = { response: "a and b", choices: ["a", "b"] };
    const input = setup(
      { kind: "multiple", method: "proportional", penalty: 1 },
      model,
      ids("a"),
      { choices: options("a", "b", "c"), locale: "ja" },
    );
    const jp = { kind: "country", country: "JP" } as const;
    const curriculum = { id: "curriculum:fictional", revision: 1 };
    const exam = { id: "exam-framework:fictional", revision: 3 };
    const alternative = {
      scope: jp,
      curriculum,
      exam,
      year: 2026,
      asOf: context.asOf,
    };
    const first = input.bundle.policies[0]!;
    input.bundle.policies.push({
      key: { ...policy, revision: 4 },
      title: "Fictional JP",
      context: alternative,
      policy: {
        ...first.policy,
        rule: { kind: "multiple", method: "exact", penalty: 0 },
        curriculum,
        exam,
        year: 2026,
      },
    });
    expect(await evaluate(input)).toMatchObject({
      status: "PARTIALLY_CORRECT",
      policy,
    });
    expect(await evaluate({ ...input, context: alternative })).toMatchObject({
      status: "INCORRECT",
      policy: { revision: 4 },
    });
    expect(
      await evaluate({
        ...input,
        context: { ...alternative, exam: { ...exam, revision: 1 } },
      }),
    ).toHaveProperty("status", "UNAVAILABLE");
    expect(
      await evaluate({ ...input, context: { ...alternative, year: 2025 } }),
    ).toHaveProperty("status", "UNAVAILABLE");
  });

  it.each([
    ["0.1", "1/10", numeric, "CORRECT"],
    ["-1.20e-3", "-3/2500", numeric, "CORRECT"],
    ["0", "-0.00", numeric, "CORRECT"],
    ["1/3", "0.333333333333333333333333", numeric, "INCORRECT"],
    ["0.3", "0,3", numeric, "DEFERRED"],
    ["0.3", "0,3", { ...numeric, decimal: "comma" }, "CORRECT"],
    ["3/4", "6/8", { ...numeric, format: "reduced-fraction" }, "INCORRECT"],
    ["3/4", "3/4", { ...numeric, format: "reduced-fraction" }, "CORRECT"],
    ["12", "13/0", numeric, "INVALID_RESPONSE"],
    ["-200", "-201", { ...numeric, relative: "0.005" }, "CORRECT"],
    ["-200", "-201.01", { ...numeric, relative: "0.005" }, "INCORRECT"],
    [
      "0",
      "-0.01",
      { ...numeric, relative: "0.1", absolute: "0.01" },
      "CORRECT",
    ],
    [
      "4",
      "14.4 km/h",
      { ...numeric, unit: { expected: "m/s", required: true, convert: true } },
      "CORRECT",
    ],
    [
      "4",
      "4 cm",
      { ...numeric, unit: { expected: "m/s", required: true, convert: true } },
      "INCORRECT",
    ],
    [
      "4",
      "4",
      { ...numeric, unit: { expected: "m/s", required: true, convert: true } },
      "INCORRECT",
    ],
    [
      "1",
      "100 cm",
      { ...numeric, unit: { expected: "m", required: true, convert: true } },
      "CORRECT",
    ],
    [
      "0",
      "32 °F",
      { ...numeric, unit: { expected: "°C", required: true, convert: true } },
      "CORRECT",
    ],
    [
      "-40",
      "-40 °F",
      { ...numeric, unit: { expected: "°C", required: true, convert: true } },
      "CORRECT",
    ],
    ["1.2", "1.20", { ...numeric, significant: 3 }, "CORRECT"],
    ["1.2", "1.2", { ...numeric, significant: 3 }, "INCORRECT"],
    ["-2.675", "-2.68", { ...numeric, roundedPlaces: 2 }, "CORRECT"],
    ["-2.675", "-2.670", { ...numeric, roundedPlaces: 2 }, "INCORRECT"],
    ["1", "1e999", numeric, "INVALID_RESPONSE"],
    ["1", "9".repeat(130), numeric, "INVALID_RESPONSE"],
  ] as const)(
    "grades exact numeric model %s against %s",
    async (expected, observed, rule, outcome) => {
      expect(
        await evaluate(setup(rule, { response: expected }, text(observed))),
      ).toHaveProperty("status", outcome);
    },
  );

  it("applies only explicitly registered normalization and accepted variants", async () => {
    const match = (
      expected: string,
      observed: string,
      rule: GradingRule = literal,
      locale = "ja",
    ) =>
      evaluate(
        setup(
          rule,
          { response: expected, accepted: ["正解"] },
          text(observed),
          { locale },
        ),
      );
    expect(await match("が", " か\u3099 ")).toHaveProperty("status", "CORRECT");
    expect(await match("가", "가", literal, "ko")).toHaveProperty(
      "status",
      "CORRECT",
    );
    expect(await match("你", "正解", literal, "zh")).toHaveProperty(
      "status",
      "CORRECT",
    );
    expect(await match("mǎ", "ma", literal, "zh")).toHaveProperty(
      "status",
      "INCORRECT",
    );
    expect(await match("a", "ɑ")).toHaveProperty("status", "INCORRECT");
    expect(
      await match("Ａ", "A", { ...literal, normalization: "NFKC" }),
    ).toHaveProperty("status", "CORRECT");
    expect(
      await match("I", "ı", { ...literal, ignoreCase: true }, "tr"),
    ).toHaveProperty("status", "CORRECT");
    expect(
      await match("go", "go!", { ...literal, ignorePunctuation: true }),
    ).toHaveProperty("status", "CORRECT");
  });

  it.each([
    ["x^2-1", "(x-1)(x+1)", "polynomial", "CORRECT"],
    ["x^2-1", "x^2+1", "polynomial", "INCORRECT"],
    ["x^2", "-x^2", "polynomial", "INCORRECT"],
    ["x^2", "(-x)^2", "polynomial", "CORRECT"],
    ["x/4", "0.25x", "polynomial", "CORRECT"],
    ["1", "x/x", "polynomial", "DEFERRED"],
    ["1", "sin(x)", "polynomial", "DEFERRED"],
    ["1", "<b>1</b>", "polynomial", "DEFERRED"],
    ["1", "x^999999", "polynomial", "DEFERRED"],
    ["1", "(".repeat(20) + "1" + ")".repeat(20), "polynomial", "DEFERRED"],
    ["x=2", "2x+1=5", "linear-equation", "CORRECT"],
    ["x=2", "x=3", "linear-equation", "INCORRECT"],
    ["x=2", "x^2=4", "linear-equation", "DEFERRED"],
    ["x=2", "x=x", "linear-equation", "DEFERRED"],
  ] as const)(
    "evaluates symbolic model %s against %s",
    async (expected, observed, form, outcome) => {
      expect(
        await evaluate(
          setup(
            { kind: "symbolic", form, variable: "x" },
            { response: expected },
            text(observed),
          ),
        ),
      ).toHaveProperty("status", outcome);
    },
  );

  it("grades incomplete cells and order using the declared denominator and stable identity", async () => {
    const base = { kind: "cells", method: "weighted", penalty: 0 } as const;
    const structured = {
      response: "4, 7",
      cells: { first: ["4"], second: ["7"] },
    };
    const grid = setup(
      {
        ...base,
        slots: [
          { id: "first", points: 2, match: "number" },
          { id: "second", points: 1, match: "number" },
        ],
      },
      structured,
      cells({ first: "8/2", second: "" }),
      { fields: options("first", "second") },
    );
    grid.session.entries[0]!.responseState = "partial";
    expect(await evaluate(grid)).toMatchObject({
      status: "PARTIALLY_CORRECT",
      score: { earned: 4, maximum: 6 },
      details: [
        { state: "correct", points: 2 },
        { state: "missing", points: 0 },
      ],
    });
    const ordered = setup(
      {
        ...base,
        slots: ["a", "b", "c"].map((id) => ({ id, points: 1, match: "id" })),
      },
      { response: "a, b, c", cells: { a: ["a"], b: ["b"], c: ["c"] } },
      undefined,
      { type: "order", choices: options("a", "b", "c") },
    );
    const entry = ordered.session.entries[0]!;
    entry.choiceOrder = ["c", "b", "a"];
    entry.response = cells({ c: "a", b: "b", a: "c" });
    expect(await evaluate(ordered)).toHaveProperty("status", "CORRECT");
    entry.response = cells({ c: "a", b: "a" });
    expect(await evaluate(ordered)).toMatchObject({
      status: "INVALID_RESPONSE",
      reason: "duplicate-structured",
    });
    entry.response = cells({ c: "a" });
    expect(await evaluate(ordered)).toMatchObject({
      status: "PARTIALLY_CORRECT",
      score: { earned: 2 },
    });
  });

  it("keeps unscored outcomes outside confirmed totals and appends reassessment events", async () => {
    const input = setup(numeric, { response: "2" }, text("2"));
    const first = await evaluate(input);
    const event = evaluationEvent(input.session, 0, first);
    input.bundle.answer = { ...answer, revision: 4 };
    input.bundle.model = { response: "3" };
    const changed = await evaluate(input);
    const updated = evaluationEvent(input.session, 0, changed, event);
    const manual = await evaluate(
      setup(
        { kind: "manual" },
        { response: "Supporting argument" },
        text("My proof"),
      ),
    );
    const unanswered = await evaluate(setup(numeric, { response: "0" }));
    expect(manual).toMatchObject({
      status: "MANUAL_REVIEW_REQUIRED",
      policyMaximum: 6,
    });
    expect(manual.score).toBeUndefined();
    expect(unanswered).toMatchObject({
      status: "UNANSWERED",
      score: { earned: 0 },
    });
    expect(updated).toMatchObject({
      prior: event.id,
      result: { answer: { revision: 4 }, status: "INCORRECT" },
    });
    expect(event.result).toMatchObject({
      answer: { revision: 3 },
      status: "CORRECT",
    });
    expect(updated.id).not.toBe(event.id);
    expect(
      summarize([first, manual, unanswered, { ...changed, assisted: true }]),
    ).toMatchObject({
      earned: 6,
      maximum: 12,
      policyMaximum: 24,
      scoreCount: 2,
      complete: false,
    });
  });
});

const generators = [
  "fraction-sum",
  "linear-equation",
  "sample-median",
  "constant-speed",
  "molecular-ratio",
  "contextual-vocabulary",
  "filter-count",
  "linear-equilibrium",
];
it.each(generators)(
  "grades the exact %s replay and rejects each changed replay dimension",
  async (module) => {
    const type = module === "contextual-vocabulary" ? "choice" : "numeric";
    const rule: Rule = {
      key: { id: "question-generator:" + module, revision: 1 },
      title: module,
      data: {
        module,
        version: 1,
        parameters: {},
        type,
        difficulty: "standard",
        level: 4,
      },
      facets: {
        type,
        difficulty: "standard",
        level: 4,
        locale: "en",
        scope,
        disciplines: [],
        topics: [],
        courses: [],
        units: [],
        curricula: [],
        exams: [],
      },
    };
    const instance = await generate(rule, 104);
    const session = startSession({ ...config, mode: "generated" }, [instance]);
    session.state = "submitted";
    const entry = session.entries[0]!;
    const expected = instance.verification.answer;
    entry.response = type === "choice" ? ids(expected) : text(expected);
    const input = {
      kind: "generated" as const,
      rule,
      mode: "submitted" as const,
      session,
      position: 0,
    };
    expect(await evaluate(input)).toMatchObject({
      status: "CORRECT",
      replay: instance.replay,
    });
    if (type === "choice")
      entry.response = ids(
        instance.prompt.choices!.find(({ id }) => id !== expected)!.id,
      );
    else entry.response = text("99999/1");
    expect(await evaluate(input)).toHaveProperty("status", "INCORRECT");
    for (const change of [
      { seed: 105 },
      { module: "other" },
      { moduleVersion: 2 },
      { locale: "ja" },
      { rule: { ...rule.key, revision: 2 } },
      { instanceId: "mismatch" },
      { parameterFingerprint: "mismatch" },
    ]) {
      entry.replay = { ...instance.replay, ...change };
      expect(await evaluate(input)).toMatchObject({
        status: "UNAVAILABLE",
        reason: "replay-mismatch",
      });
    }
  },
);
