import { describe, expect, it } from "vitest";
import {
  generate,
  prepareRule,
} from "../../packages/assessment-engine/src/generate.ts";
import { buildBank } from "../../packages/assessment-engine/src/bank.ts";
import type {
  Facets,
  Prompt,
  Rule,
  Selection,
} from "../../packages/assessment-engine/src/contracts.ts";
import {
  evaluationRequest,
  matches,
  selectQuestions,
  startSession,
  storeResponse,
} from "../../packages/assessment-engine/src/session.ts";
import { publication } from "../../packages/content-schema/src/publication.ts";
import { validateRegistry } from "../../packages/content-schema/src/validation.ts";
import { record, ref, registry, reviewed } from "../fixtures/content-engine.ts";

const emptyFacets: Facets = {
  disciplines: [],
  topics: [],
  courses: [],
  units: [],
  curricula: [],
  exams: [],
  scope: { kind: "international" },
  locale: "en",
  type: "numeric",
  level: 4,
  difficulty: "standard",
};
const filters: Selection = {
  mode: "fixed",
  count: 3,
  seed: 1234,
  shuffle: true,
};
const rule: Rule = {
  key: { id: "question-generator:linear-equation", revision: 1 },
  title: "Linear equation",
  facets: emptyFacets,
  data: {
    module: "linear-equation",
    version: 1,
    level: 4,
    difficulty: "standard",
    type: "numeric",
    parameters: { maximum: 12 },
  },
};
const makePrompt = (extra: Partial<Prompt> = {}): Prompt => ({
  key: { id: "question:example", revision: 2 },
  type: "numeric",
  locale: "en",
  title: "Example",
  prompt: "Enter a value",
  ...extra,
});

describe("question records and release boundaries", () => {
  it("keeps legacy revisions and checks stable choices, answer revisions and translations", () => {
    const legacy = record("question:legacy-shape", "question", {
      prompt: "Select one",
      type: "choice",
      options: ["A", "B"],
    });
    const answer = record("answer:exact", "answer", {
      response: "First",
      choices: ["first"],
    });
    const choices = [
      { id: "first", text: "First" },
      { id: "second", text: "Second" },
    ];
    const item = record(
      "question:stable",
      "question",
      {
        prompt: "Pick one",
        type: "choice",
        practice: { level: 0, difficulty: "introductory", choices },
      },
      { links: [ref("answer", answer)] },
    );
    const valid = registry([legacy, answer, item]);
    expect(validateRegistry(valid).records[0]).toEqual(legacy);
    expect(() =>
      validateRegistry(registry([item, { ...answer, revision: 2 }])),
    ).toThrow(/MISSING_REFERENCE/);
    const invalid = {
      ...answer,
      data: { response: "Unlisted option", choices: ["third"] },
    };
    expect(() => validateRegistry(registry([item, invalid]))).toThrow(
      /QUESTION_ANSWER_OPTIONS/,
    );
    const duplicate = {
      ...item,
      data: {
        ...item.data,
        practice: {
          level: 0,
          difficulty: "standard",
          choices: [choices[0], { id: "other", text: "Ｆｉｒｓｔ" }],
        },
      },
    };
    expect(() => validateRegistry(registry([duplicate, answer]))).toThrow(
      /distinct/,
    );
    const translation = record(
      "translation:stable-ko",
      "translation",
      {
        translatedTitle: "문제",
        body: "하나를 고르세요.",
        terminology: ["문제"],
        questionChoices: [
          { id: "first", text: "첫 번째" },
          { id: "other", text: "다른 항목" },
        ],
      },
      { locale: "ko", links: [ref("original", item)] },
    );
    expect(() =>
      validateRegistry(registry([item, answer, translation])),
    ).toThrow(/QUESTION_TRANSLATION_IDS/);
  });

  it("excludes restricted, retired and expired items and keeps answer records outside the learner projection", () => {
    const answer = record("answer:key", "answer", {
      response: "PRIVATE ANSWER MARKER",
    });
    const question = record(
      "question:eligible",
      "question",
      {
        prompt: "Enter a value",
        type: "numeric",
        practice: { level: 3, difficulty: "standard" },
      },
      { links: [ref("answer", answer)] },
    );
    const restricted = record(
      "question:restricted",
      "question",
      {
        ...question.data,
        practice: { level: 3, difficulty: "standard", mode: "restricted" },
      },
      { links: question.links },
    );
    const expired = record(
      "question:expired",
      "question",
      {
        ...question.data,
        practice: {
          level: 3,
          difficulty: "standard",
          validity: {
            asOf: "2026-01-02",
            effectiveOn: "2026-01-01",
            endsBefore: "2026-02-01",
            reviewedOn: "2026-01-01",
            reviewBy: "2026-03-01",
          },
        },
      },
      { links: question.links },
    );
    const draft = record("question:unapproved", "question", question.data, {
      links: question.links,
    });
    const input = reviewed([answer, question, restricted, expired]);
    input.records.push(draft);
    const approval = validateRegistry(input);
    const published = publication(approval, {
      id: "questions",
      asOf: "2026-12-01",
      channel: "test",
    });
    const bank = buildBank(published.records, published.release.asOf);
    expect(bank.fixed.map(({ row }) => row.key.id)).toEqual([question.id]);
    expect(JSON.stringify(bank)).not.toContain("PRIVATE ANSWER MARKER");
    expect(() =>
      publication(approval, {
        id: "public",
        asOf: "2026-12-01",
        channel: "public",
        members: [{ id: question.id, revision: question.revision }],
      }),
    ).toThrow(/WRONG_CHANNEL/);
  });

  it("matches locale, jurisdiction and exact linked curriculum independently", () => {
    const scope = {
      ...emptyFacets,
      scope: {
        kind: "subdivision",
        country: "JP",
        subdivision: "JP-13",
      } as const,
      curricula: [{ id: "curriculum:fictional", revision: 2 }],
    };
    expect(
      matches(
        scope,
        {
          ...filters,
          country: "JP",
          locale: "ko",
          curriculum: "curriculum:fictional",
        },
        ["ko"],
      ),
    ).toBe(true);
    expect(matches(scope, { ...filters, country: "KR", locale: "en" })).toBe(
      false,
    );
    expect(matches(scope, { ...filters, level: 8 })).toBe(false);
    expect(
      matches(scope, { ...filters, country: "JP", subdivision: "JP-14" }),
    ).toBe(false);
    expect(
      matches(scope, { ...filters, locale: "ko", exam: "exam:fictional" }),
    ).toBe(false);
  });
});

describe("deterministic generation and session input", () => {
  it("generates ideal gear trains with independently checked turns and direction", async () => {
    const gear: Rule = {
      ...rule,
      key: { id: "question-generator:gear-train-motion", revision: 1 },
      facets: { ...emptyFacets, type: "choice", level: 3 },
      data: {
        module: "gear-train-motion",
        version: 1,
        level: 3,
        difficulty: "introductory",
        type: "choice",
        parameters: { maxRatioTerm: 5 },
      },
    };
    const coverage = new Set<string>();
    const prepared = await prepareRule(gear);
    for (let seed = 0; seed < 128; seed++) {
      const item = await generate(gear, seed, prepared);
      const values = item.prompt.prompt.match(/\d+/gu)!.map(Number);
      const hasIdler = values.length === 4;
      const input = values[0]!;
      const output = values[hasIdler ? 2 : 1]!;
      const turns = values.at(-1)!;
      const clockwise =
        item.prompt.prompt.includes("turns clockwise") ||
        item.prompt.prompt.includes("turn clockwise");
      const expectedTurns = (turns * input) / output;
      const expectedDirection =
        hasIdler === clockwise ? "clockwise" : "counterclockwise";
      const expectedText = `${expectedTurns} ${expectedTurns === 1 ? "turn" : "turns"}, ${expectedDirection}`;
      expect(
        item.prompt
          .choices!.filter((choice) => choice.text === expectedText)
          .map((choice) => choice.id),
      ).toEqual([item.verification.answer]);
      expect(await generate(gear, seed, prepared)).toEqual(item);
      coverage.add(`${hasIdler}:${clockwise}:${Math.sign(input - output)}`);
    }
    expect(coverage.size).toBe(12);
    await expect(
      prepareRule({
        ...gear,
        data: { ...gear.data, parameters: { maxRatioTerm: 9 } },
      }),
    ).rejects.toThrow(/out of range/);
  });

  it("generates conditional execution and hypothetical sieve problems with independently checked solutions", async () => {
    const conditional: Rule = {
      ...rule,
      key: { id: "question-generator:conditional-update", revision: 1 },
      facets: { ...emptyFacets, level: 2 },
      data: {
        module: "conditional-update",
        version: 1,
        level: 2,
        difficulty: "introductory",
        type: "numeric",
        parameters: { maximum: 12 },
      },
    };
    const sieve: Rule = {
      ...conditional,
      key: { id: "question-generator:sieve-opening", revision: 1 },
      facets: { ...conditional.facets, type: "choice" },
      data: {
        ...conditional.data,
        module: "sieve-opening",
        type: "choice",
        parameters: { smallMaximum: 6 },
      },
    };
    const conditionalPrepared = await prepareRule(conditional);
    const sievePrepared = await prepareRule(sieve);
    const coverage = new Set<number>();
    for (let seed = 0; seed < 128; seed++) {
      const update = await generate(conditional, seed, conditionalPrepared);
      const values = update.prompt.prompt.match(/\d+/gu)!.map(Number);
      expect(values).toHaveLength(5);
      const [initial, add, threshold, whenTrue, whenFalse] = values;
      const current = initial! + add!;
      coverage.add(Math.sign(current - threshold!));
      expect(Number(update.verification.answer)).toBe(
        current + (current >= threshold! ? whenTrue! : whenFalse!),
      );
      const opening = await generate(sieve, seed, sievePrepared);
      const [small, large] = opening.prompt.prompt.match(/\d+/gu)!.map(Number);
      const valid = opening.prompt.choices!.filter(({ text }) => {
        const width = Number.parseInt(text, 10);
        return width > small! && width <= large!;
      });
      expect(
        new Set(opening.prompt.choices!.map(({ text }) => text)).size,
      ).toBe(4);
      expect(valid.map(({ id }) => id)).toEqual([opening.verification.answer]);
    }
    expect([...coverage].sort()).toEqual([-1, 0, 1]);
    expect(await generate(conditional, 19)).toEqual(
      await generate(conditional, 19),
    );
    expect(await generate(sieve, 19)).toEqual(await generate(sieve, 19));
    await expect(
      prepareRule({
        ...conditional,
        data: { ...conditional.data, parameters: { maximum: 0 } },
      }),
    ).rejects.toThrow("out of range");
    await expect(
      prepareRule({
        ...sieve,
        data: { ...sieve.data, parameters: { smallMaximum: 99 } },
      }),
    ).rejects.toThrow("out of range");
    await expect(
      prepareRule({ ...sieve, facets: { ...sieve.facets, locale: "ko" } }),
    ).rejects.toThrow("Unsupported generator");
  });

  it("replays a rule revision independently of parameter object insertion order", async () => {
    const result = await generate(rule, 42);
    expect(
      await generate({ ...rule, data: { ...rule.data, parameters: {} } }, 42),
    ).not.toEqual(result);
    expect(await generate(rule, 42)).toEqual(result);
    const revised = await generate(
      { ...rule, key: { ...rule.key, revision: 2 } },
      42,
    );
    expect(revised.prompt.prompt).toEqual(result.prompt.prompt);
    expect(revised.replay.instanceId).not.toEqual(result.replay.instanceId);
    expect(result.verification.reasoning).toContain("nonzero");
    await expect(generate(rule, -1)).rejects.toThrow(/32-bit/);
    await expect(
      prepareRule({
        ...rule,
        data: { ...rule.data, parameters: { unsupported: 1 } },
      }),
    ).rejects.toThrow(/Unknown/);
    await expect(
      prepareRule({
        ...rule,
        data: { ...rule.data, parameters: { maximum: 15000 } },
      }),
    ).rejects.toThrow(/out of range/);
    await expect(
      prepareRule({ ...rule, data: { ...rule.data, version: 8 } }),
    ).rejects.toThrow(/Unsupported/);
  });

  it("deduplicates exact IDs and equivalent fixed prompts then bounds generation retries", async () => {
    const rows = [
      {
        key: { id: "question:a", revision: 1 },
        title: "A",
        facets: emptyFacets,
        signature: "signature-one",
      },
      {
        key: { id: "question:a", revision: 2 },
        title: "A revised",
        facets: emptyFacets,
        signature: "signature-two",
      },
      {
        key: { id: "question:b", revision: 1 },
        title: "B",
        facets: emptyFacets,
        signature: "signature-one",
      },
    ];
    const fixed = await selectQuestions(rows, [], {
      ...filters,
      shuffle: false,
    });
    expect(fixed.results).toHaveLength(1);
    const limited = await selectQuestions(
      [],
      [{ ...rule, data: { ...rule.data, version: 999 } }],
      { ...filters, mode: "generated" },
    );
    expect(limited.results).toEqual([]);
    expect(limited.attempts).toBeLessThanOrEqual(24);
    await expect(
      selectQuestions([], [], { ...filters, count: 21 }),
    ).rejects.toThrow();
  });

  it("preserves response IDs across randomized display, rejects invalid input, and never produces a score", () => {
    const prompt = makePrompt({
      type: "multiple",
      choices: [
        { id: "first", text: "First" },
        { id: "second", text: "Second" },
      ],
    });
    const session = startSession(filters, [{ prompt }]);
    expect(
      storeResponse(session, 0, prompt, { kind: "choice", ids: ["second"] }),
    ).toBe("answered");
    expect(() =>
      storeResponse(session, 0, prompt, { kind: "choice", ids: ["unknown"] }),
    ).toThrow(/Invalid/);
    expect(() =>
      storeResponse(
        session,
        0,
        { ...prompt, key: { ...prompt.key, revision: 3 } },
        { kind: "choice", ids: [] },
      ),
    ).toThrow(/mismatch/);
    expect(evaluationRequest(session, 0, emptyFacets.scope)).toBeUndefined();
    session.state = "submitted";
    expect(evaluationRequest(session, 0, emptyFacets.scope)).toMatchObject({
      assessmentVersion: 1,
      question: prompt.key,
      response: { kind: "choice", ids: ["second"] },
    });
    expect(() =>
      storeResponse(session, 0, prompt, { kind: "choice", ids: [] }),
    ).toThrow();
  });

  it("handles partial ordering and inert written input with strict response limits", () => {
    const order = makePrompt({
      type: "order",
      choices: [
        { id: "a", text: "A" },
        { id: "b", text: "B" },
      ],
    });
    const text = makePrompt({ type: "text" });
    const session = startSession(filters, [
      { prompt: order },
      { prompt: text },
    ]);
    expect(
      storeResponse(session, 0, order, {
        kind: "cells",
        values: { a: "a", b: "a" },
      }),
    ).toBe("partial");
    expect(
      storeResponse(session, 0, order, {
        kind: "cells",
        values: { a: "b", b: "a" },
      }),
    ).toBe("answered");
    expect(
      storeResponse(session, 1, text, {
        kind: "text",
        value: "<b>plain text</b>",
      }),
    ).toBe("answered");
    expect(session.entries[1]?.response).toEqual({
      kind: "text",
      value: "<b>plain text</b>",
    });
    expect(() =>
      storeResponse(session, 1, text, {
        kind: "text",
        value: "a".repeat(4001),
      }),
    ).toThrow();
  });
});
