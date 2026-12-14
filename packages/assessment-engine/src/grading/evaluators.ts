import type {
  GradingCells,
  GradingRule,
} from "../../../content-schema/src/grading.ts";
import type { Option, Prompt, Response } from "../contracts.ts";
import {
  absolute,
  add,
  atMost,
  equal,
  multiply,
  negate,
  parseNumber,
  rational,
  round,
  type Rational,
} from "./rational.ts";
import { polynomial, samePolynomial } from "./symbolic.ts";

export type ModelAnswer = {
  response: string;
  choices?: string[];
  accepted?: string[];
  cells?: GradingCells;
};
export type Detail = {
  id: string;
  state: "correct" | "incorrect" | "missing" | "extra";
  points: number;
};
type Mark = { earned: number; reason: string; details?: Detail[] };
type NoMark = {
  state: "INVALID_RESPONSE" | "DEFERRED" | "MANUAL_REVIEW_REQUIRED";
  reason: string;
};
const invalid: NoMark = { state: "INVALID_RESPONSE", reason: "response-form" };
const defer: NoMark = { state: "DEFERRED", reason: "outside-supported-form" };
const mark = (
  earned: number,
  reason = "compared",
  details?: Detail[],
): Mark => ({ earned, reason, details });
const within = (value: number, maximum: number) =>
  Math.max(0, Math.min(value, maximum));

function normalize(
  value: string,
  rule: Extract<GradingRule, { kind: "text" }>,
  locale: string,
) {
  let text =
    rule.normalization === "none" ? value : value.normalize(rule.normalization);
  if (rule.trim) text = text.trim();
  if (rule.ignoreCase) text = text.toLocaleLowerCase(locale);
  if (rule.ignorePunctuation) text = text.replace(/\p{P}/gu, "");
  return text;
}

const unit = (dimension: string, scale: Rational, offset = rational(0n)) => ({
  dimension,
  scale,
  offset,
});
const units = {
  m: unit("distance", rational(1n)),
  cm: unit("distance", rational(1n, 100n)),
  km: unit("distance", rational(1000n)),
  s: unit("time", rational(1n)),
  min: unit("time", rational(60n)),
  "m/s": unit("speed", rational(1n)),
  "km/h": unit("speed", rational(5n, 18n)),
  K: unit("temperature", rational(1n)),
  "°C": unit("temperature", rational(1n), rational(27315n, 100n)),
  "°F": unit("temperature", rational(5n, 9n), rational(45967n, 180n)),
  A: unit("current", rational(1n)),
};

function numeric(
  input: string,
  expected: string,
  rule: Extract<GradingRule, { kind: "numeric" }>,
  maximum: number,
): Mark | NoMark {
  const target = parseNumber(expected, "dot");
  if (!target) throw new Error("Invalid numeric model answer");
  const mention = /^(.*?)\s*([a-z°]+(?:\/[a-z]+)?)$/iu.exec(input.trim());
  const suffix = mention?.[2];
  const supplied =
    suffix && Object.hasOwn(units, suffix)
      ? units[suffix as keyof typeof units]
      : undefined;
  let observed = parseNumber(input, rule.decimal);
  if (!observed && mention && supplied)
    observed = parseNumber(mention[1]!, rule.decimal);
  if (!observed) {
    if (/^[+-]?\d+(?:[.,]\d+)+$/u.test(input.trim())) return defer;
    return invalid;
  }
  if (supplied && !rule.unit) return invalid;
  let value = observed.value;
  const expectedValue =
    rule.roundedPlaces === undefined
      ? target.value
      : round(target.value, rule.roundedPlaces);
  if (rule.unit) {
    const targetUnit = units[rule.unit.expected];
    if (!supplied && rule.unit.required) return mark(0, "missing-unit");
    if (
      supplied &&
      ((!rule.unit.convert && suffix !== rule.unit.expected) ||
        supplied.dimension !== targetUnit.dimension)
    )
      return mark(0, "incompatible-unit");
    if (supplied) {
      value = multiply(
        add(
          add(multiply(value, supplied.scale), supplied.offset),
          negate(targetUnit.offset),
        ),
        rational(targetUnit.scale.d, targetUnit.scale.n),
      );
    }
  }
  if (rule.format === "reduced-fraction" && !observed.reduced)
    return mark(0, "fraction-form");
  if (
    rule.significant !== undefined &&
    observed.significant !== rule.significant
  )
    return mark(0, "significant-figures");
  if (
    rule.roundedPlaces !== undefined &&
    observed.places !== rule.roundedPlaces
  )
    return mark(0, "rounding-places");
  const distance = absolute(add(value, negate(expectedValue)));
  const absoluteLimit = rule.absolute
    ? parseNumber(rule.absolute, "dot")!.value
    : rational(0n);
  const relativeLimit = rule.relative
    ? multiply(
        absolute(expectedValue),
        parseNumber(rule.relative, "dot")!.value,
      )
    : rational(0n);
  return atMost(distance, absoluteLimit) || atMost(distance, relativeLimit)
    ? mark(maximum)
    : mark(0, "numeric-mismatch");
}

const ids = (items?: Option[]) => (items ?? []).map(({ id }) => id);
const sameSet = (a: string[], b: string[]) =>
  a.length === b.length &&
  new Set(a).size === a.length &&
  a.every((id) => b.includes(id));

export function validateModel(
  prompt: Prompt,
  answer: ModelAnswer,
  rule: GradingRule,
) {
  const type = prompt.type;
  if (rule.kind === "manual") return;
  if (rule.kind === "choice" || rule.kind === "multiple") {
    const supported =
      rule.kind === "choice" ? ["choice", "boolean"] : ["multiple"];
    const expected = answer.choices ?? [];
    if (
      !supported.includes(type) ||
      !expected.length ||
      new Set(expected).size !== expected.length ||
      (rule.kind === "choice" && expected.length !== 1) ||
      expected.some((id) => !ids(prompt.choices).includes(id)) ||
      (rule.kind === "multiple" &&
        (rule.required ?? []).some((id) => !expected.includes(id)))
    )
      throw new Error("Invalid choice model");
    return;
  }
  if (rule.kind === "cells") {
    const expected = answer.cells ?? {};
    const slots = ids(type === "order" ? prompt.choices : prompt.fields);
    if (
      !["order", "match", "classify", "table", "matrix", "blank"].includes(
        type,
      ) ||
      !sameSet(
        slots,
        rule.slots.map(({ id }) => id),
      ) ||
      !sameSet(slots, Object.keys(expected))
    )
      throw new Error("Invalid structured model");
    for (const slot of rule.slots) {
      const values = expected[slot.id] ?? [];
      if (
        !values.length ||
        (slot.match === "number" &&
          values.some((value) => !parseNumber(value, "dot"))) ||
        ((type === "order" || prompt.categories) &&
          (slot.match !== "id" ||
            values.some(
              (value) =>
                !ids(
                  type === "order" ? prompt.choices : prompt.categories,
                ).includes(value),
            )))
      )
        throw new Error("Invalid structured slot");
    }
    if (
      ["order", "match"].includes(type) &&
      (!slots.every((id) => expected[id]?.length === 1) ||
        new Set(slots.map((id) => expected[id]?.[0])).size !== slots.length)
    )
      throw new Error("Structured model requires distinct stable values");
    return;
  }
  if (rule.kind !== type)
    throw new Error("Evaluator and response type mismatch");
  if (
    rule.kind === "numeric" &&
    (!parseNumber(answer.response, "dot") ||
      (rule.roundedPlaces !== undefined && rule.unit?.convert))
  )
    throw new Error("Invalid numeric model or incompatible precision policy");
  if (
    rule.kind === "symbolic" &&
    polynomial(answer.response, rule.variable).form !== rule.form
  )
    throw new Error("Invalid symbolic model");
  if (
    rule.kind === "text" &&
    [answer.response, ...(answer.accepted ?? [])].some(
      (value) => !normalize(value, rule, prompt.locale),
    )
  )
    throw new Error("Empty normalized answer");
}

function gradeCells(
  prompt: Prompt,
  response: Response,
  answer: ModelAnswer,
  rule: Extract<GradingRule, { kind: "cells" }>,
  maximum: number,
  order: string[],
): Mark | NoMark {
  if (response.kind !== "cells") return invalid;
  const isOrder = prompt.type === "order";
  const keys = isOrder ? order : ids(prompt.fields);
  if (
    Object.keys(response.values).length > keys.length ||
    Object.entries(response.values).some(
      ([id, value]) =>
        !keys.includes(id) ||
        typeof value !== "string" ||
        value.length > 4000 ||
        (value !== "" &&
          (isOrder || prompt.categories) &&
          !ids(isOrder ? prompt.choices : prompt.categories).includes(value)),
    )
  )
    return invalid;
  const observed = keys.map((id) =>
    Object.hasOwn(response.values, id) ? response.values[id]! : "",
  );
  if (
    (isOrder || prompt.type === "match") &&
    new Set(observed.filter(Boolean)).size !== observed.filter(Boolean).length
  )
    return { state: "INVALID_RESPONSE", reason: "duplicate-structured" };
  const denominator = rule.slots.reduce((sum, slot) => sum + slot.points, 0);
  let raw = 0;
  const details: Detail[] = rule.slots.map((slot, i) => {
    const given = isOrder
      ? (observed[i] ?? "")
      : (observed[keys.indexOf(slot.id)] ?? "");
    if (!given.trim()) return { id: slot.id, state: "missing", points: 0 };
    const correct = answer.cells![slot.id]!.some((candidate) => {
      if (slot.match === "id") return given === candidate;
      if (slot.match === "text")
        return (
          given.trim().normalize("NFC") === candidate.trim().normalize("NFC")
        );
      const number = parseNumber(given, "dot");
      return (
        number && equal(number.value, parseNumber(candidate, "dot")!.value)
      );
    });
    const points = correct ? slot.points : -rule.penalty;
    raw += points;
    return { id: slot.id, state: correct ? "correct" : "incorrect", points };
  });
  const full = details.every(({ state }) => state === "correct");
  return mark(
    full
      ? maximum
      : rule.method === "weighted"
        ? (within(raw, denominator) * maximum) / denominator
        : 0,
    "structured",
    details,
  );
}

export function compare(
  prompt: Prompt,
  response: Response,
  answer: ModelAnswer,
  rule: GradingRule,
  maximum: number,
  order: string[],
): Mark | NoMark {
  if (rule.kind === "manual")
    return { state: "MANUAL_REVIEW_REQUIRED", reason: "rubric-required" };
  if (rule.kind === "cells")
    return gradeCells(prompt, response, answer, rule, maximum, order);
  if (rule.kind === "choice" || rule.kind === "multiple") {
    if (
      response.kind !== "choice" ||
      !Array.isArray(response.ids) ||
      response.ids.length > 16 ||
      new Set(response.ids).size !== response.ids.length ||
      response.ids.some((id) => !ids(prompt.choices).includes(id)) ||
      (rule.kind === "choice" && response.ids.length !== 1)
    )
      return invalid;
    const expected = answer.choices!;
    const correct = response.ids.filter((id) => expected.includes(id));
    const extra = response.ids.filter((id) => !expected.includes(id));
    const details: Detail[] = [
      ...expected.map((id): Detail => ({
        id,
        state: correct.includes(id) ? "correct" : "missing",
        points: correct.includes(id) ? 1 : 0,
      })),
      ...extra.map((id): Detail => ({
        id,
        state: "extra",
        points: rule.kind === "multiple" ? -rule.penalty : 0,
      })),
    ];
    if (sameSet(response.ids, expected))
      return mark(maximum, "choices", details);
    if (
      rule.kind !== "multiple" ||
      rule.method === "exact" ||
      rule.required?.some((id) => !correct.includes(id))
    )
      return mark(0, "choices", details);
    // Selecting extra options cannot produce a fully correct result, even under a zero-penalty policy.
    const raw = Math.min(
      expected.length - 1,
      correct.length - extra.length * rule.penalty,
    );
    return mark(
      (within(raw, expected.length) * maximum) / expected.length,
      "choices",
      details,
    );
  }
  if (
    response.kind !== "text" ||
    typeof response.value !== "string" ||
    !response.value.trim() ||
    response.value.length > 4000
  )
    return invalid;
  if (rule.kind === "numeric")
    return numeric(response.value, answer.response, rule, maximum);
  if (rule.kind === "text") {
    const normalized = normalize(response.value, rule, prompt.locale);
    if (!normalized) return invalid;
    return mark(
      [answer.response, ...(answer.accepted ?? [])].some(
        (item) => normalize(item, rule, prompt.locale) === normalized,
      )
        ? maximum
        : 0,
    );
  }
  try {
    const observed = polynomial(response.value, rule.variable);
    const target = polynomial(answer.response, rule.variable);
    if (observed.form !== target.form) return defer;
    return mark(samePolynomial(observed, target) ? maximum : 0, "symbolic");
  } catch {
    return defer;
  }
}
