import assert from "node:assert/strict";
import type { GradingRule } from "../packages/content-schema/src/grading.ts";
import type {
  Prompt,
  Response,
  Rule,
} from "../packages/assessment-engine/src/contracts.ts";
import {
  evaluate,
  type GradingBundle,
} from "../packages/assessment-engine/src/grading/evaluate.ts";
import { generate } from "../packages/assessment-engine/src/generate.ts";
import { startSession } from "../packages/assessment-engine/src/session.ts";
import type { ModelAnswer } from "../packages/assessment-engine/src/grading/evaluators.ts";

const key = { id: "question:grading-scale", revision: 1 };
const scope = { kind: "international" } as const;
const context = { scope, asOf: "2026-06-01" };
const config = { mode: "fixed" as const, seed: 1, count: 1, shuffle: false };
const options = [
  { id: "a", text: "A" },
  { id: "b", text: "B" },
];
type Sample = { prompt: Prompt; bundle: GradingBundle; response: Response };
function sample(
  rule: GradingRule,
  model: ModelAnswer,
  response: Response,
  extra?: Partial<Prompt>,
): Sample {
  const type =
    rule.kind === "cells"
      ? "matrix"
      : rule.kind === "manual"
        ? "proof"
        : rule.kind;
  const prompt: Prompt = {
    key,
    title: "Scale fixture",
    prompt: "Synthetic scale case",
    type,
    locale: "en",
    ...extra,
  };
  return {
    prompt,
    response,
    bundle: {
      question: key,
      answer: { id: "answer:grading-scale", revision: 1 },
      model,
      prompt,
      policies: [
        {
          key: { id: "grading-contract:grading-scale", revision: 1 },
          title: "Synthetic scale policy",
          context: { scope },
          policy: {
            version: 1,
            maximum: 1,
            rule,
            effectiveOn: "2026-01-01",
            reveal: "submitted",
          },
        },
      ],
    },
  };
}
const choose = sample(
  { kind: "choice" },
  { response: "A", choices: ["a"] },
  { kind: "choice", ids: ["a"] },
  { choices: options },
);
const number = sample(
  { kind: "numeric", decimal: "dot" },
  { response: "7/4" },
  { kind: "text", value: "1.75" },
);
const symbolic = sample(
  { kind: "symbolic", form: "polynomial", variable: "x" },
  { response: "x^2-9" },
  { kind: "text", value: "(x-3)(x+3)" },
);
const matrix = sample(
  {
    kind: "cells",
    method: "weighted",
    penalty: 0,
    slots: options.map(({ id }) => ({ id, points: 1, match: "number" })),
  },
  { response: "4 and 7", cells: { a: ["4"], b: ["7"] } },
  { kind: "cells", values: { a: "4", b: "7" } },
  { fields: options },
);
const cases = [choose, number, symbolic, matrix];
const wrong: Response[] = [
  { kind: "choice", ids: ["b"] },
  { kind: "text", value: "1.74" },
  { kind: "text", value: "x^2+9" },
  { kind: "cells", values: { a: "40", b: "70" } },
];

function sessionFor(samples: Sample[]) {
  const session = startSession({ ...config, count: samples.length }, samples);
  session.state = "submitted";
  samples.forEach(({ response }, position) => {
    session.entries[position]!.response = response;
    session.entries[position]!.responseState = "answered";
  });
  return session;
}
async function batch(count: number) {
  const start = performance.now();
  let correct = 0,
    incorrect = 0,
    failure = 0,
    deferred = 0;
  for (let offset = 0; offset < count; offset += 20) {
    const samples = Array.from(
      { length: Math.min(20, count - offset) },
      (_, index) => {
        const position = offset + index;
        const type = position % cases.length;
        const item = cases[type]!;
        return Math.floor(position / cases.length) % 2 === 0
          ? item
          : { ...item, response: wrong[type]! };
      },
    );
    const session = sessionFor(samples);
    for (const [position, { prompt, bundle }] of samples.entries()) {
      const result = await evaluate({
        kind: "fixed",
        mode: "submitted",
        context,
        prompt,
        bundle,
        session,
        position,
      });
      const expected =
        Math.floor((offset + position) / cases.length) % 2 === 0
          ? "CORRECT"
          : "INCORRECT";
      if (result.status === "CORRECT") correct++;
      if (result.status === "INCORRECT") incorrect++;
      if (result.status === "DEFERRED") deferred++;
      if (result.status !== expected) failure++;
    }
  }
  assert.equal(failure, 0);
  return {
    count,
    milliseconds: performance.now() - start,
    correct,
    incorrect,
    failure,
    deferred,
  };
}
const individual = [];
for (const { prompt, bundle, response } of cases) {
  const session = sessionFor([{ prompt, bundle, response }]);
  const start = performance.now();
  assert.equal(
    (
      await evaluate({
        kind: "fixed",
        mode: "submitted",
        context,
        prompt,
        bundle,
        session,
        position: 0,
      })
    ).status,
    "CORRECT",
  );
  individual.push({
    type: prompt.type,
    milliseconds: performance.now() - start,
  });
}
const type = "numeric";
const rule: Rule = {
  key: { id: "question-generator:fraction-sum", revision: 1 },
  title: "Synthetic fractions",
  data: {
    module: "fraction-sum",
    version: 1,
    parameters: { maxDenominator: 10 },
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
const instance = await generate(rule, 2026);
const replaySession = startSession({ ...config, mode: "generated" }, [
  instance,
]);
replaySession.state = "submitted";
replaySession.entries[0]!.response = {
  kind: "text",
  value: instance.verification.answer,
};
const replayStarted = performance.now();
assert.equal(
  (
    await evaluate({
      kind: "generated",
      rule,
      mode: "submitted",
      session: replaySession,
      position: 0,
    })
  ).status,
  "CORRECT",
);
const replayMs = performance.now() - replayStarted;
const casesMeasured = [];
for (const size of [1, 20, 1000, 10000]) casesMeasured.push(await batch(size));
if (process.argv.includes("--extended")) {
  const partial = sample(
    { kind: "multiple", method: "proportional", penalty: 0 },
    { response: "Both", choices: ["a", "b"] },
    { kind: "choice", ids: ["a"] },
    { choices: options },
  );
  const written = sample(
    {
      kind: "text",
      normalization: "NFKC",
      trim: true,
      ignoreCase: true,
      ignorePunctuation: false,
    },
    { response: "Synthetic response" },
    { kind: "text", value: " synthetic response " },
  );
  const manual = sample(
    { kind: "manual" },
    { response: "Supporting evidence" },
    { kind: "text", value: "My own explanation" },
  );
  const extendedCases = [
    ...cases.map((item) => ({ item, expected: "CORRECT" })),
    ...cases.map((item, index) => ({
      item: { ...item, response: wrong[index]! },
      expected: "INCORRECT",
    })),
    { item: partial, expected: "PARTIALLY_CORRECT" },
    { item: written, expected: "CORRECT" },
    { item: manual, expected: "MANUAL_REVIEW_REQUIRED" },
    {
      item: { ...number, response: { kind: "text", value: "13/0" } as const },
      expected: "INVALID_RESPONSE",
    },
    {
      item: {
        ...symbolic,
        response: { kind: "text", value: "sin(x)" } as const,
      },
      expected: "DEFERRED",
    },
  ];
  for (const count of [1000, 10000, 100000, 500000, 1000000, 2000000]) {
    const start = performance.now();
    const statusCounts: Record<string, number> = {};
    const samples: number[] = [];
    for (let offset = 0; offset < count; offset += 20) {
      const group = Array.from(
        { length: Math.min(20, count - offset) },
        (_, index) => extendedCases[(offset + index) % extendedCases.length]!,
      );
      const session = sessionFor(group.map(({ item }) => item));
      for (const [position, { item, expected }] of group.entries()) {
        const began = performance.now();
        const result = await evaluate({
          kind: "fixed",
          mode: "submitted",
          context,
          prompt: item.prompt,
          bundle: item.bundle,
          session,
          position,
        });
        assert.equal(result.status, expected);
        if (expected === "MANUAL_REVIEW_REQUIRED")
          assert.equal(result.score, undefined);
        statusCounts[result.status] = (statusCounts[result.status] ?? 0) + 1;
        if ((offset + position) % 100 === 0)
          samples.push(performance.now() - began);
      }
    }
    const milliseconds = performance.now() - start;
    samples.sort((a, b) => a - b);
    const p = (fraction: number) =>
      samples[Math.ceil(samples.length * fraction) - 1];
    console.log(
      JSON.stringify({
        extendedCount: count,
        milliseconds,
        statusCounts,
        evaluationSamples: samples.length,
        p50Ms: p(0.5),
        p95Ms: p(0.95),
        p99Ms: p(0.99),
        failure: 0,
        maxRssKiB: process.resourceUsage().maxRSS,
      }),
    );
  }
}
console.log(
  JSON.stringify(
    {
      individual,
      replayMs,
      casesMeasured,
      maxRssKiB: process.resourceUsage().maxRSS,
      node: process.version,
    },
    null,
    2,
  ),
);
