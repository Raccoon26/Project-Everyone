import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  addRevision,
  record,
  ref,
  registry,
} from "../fixtures/content-engine.ts";
import { validateRegistry } from "../../packages/content-schema/src/validation.ts";
import { publication } from "../../packages/content-schema/src/publication.ts";
import {
  translationIndex,
  translationReviewState,
} from "../../packages/content-schema/src/translation.ts";
import {
  parseCatalog,
  checkSectionMessages,
  translator,
} from "../../packages/localization/src/messages.ts";
import {
  cleanValues,
  regions,
} from "../../packages/localization/src/preferences.ts";
import { languageRegistry } from "../../packages/localization/src/routes.ts";
import englishSections from "../../content/localization/sections/en.json" with { type: "json" };

const answer = record("answer:dev22-choice", "answer", {
  response: "Half",
  choices: ["half"],
});
const question = record(
  "question:dev22-choice",
  "question",
  {
    prompt: "Choose `math:1/2`.",
    format: "markdown",
    type: "choice",
    practice: {
      level: 1,
      difficulty: "standard",
      choices: [
        { id: "half", text: "One half" },
        { id: "third", text: "One third" },
      ],
    },
  },
  { links: [ref("answer", answer)] },
);
const translated = record(
  "translation:dev22-choice-ja",
  "translation",
  {
    translatedTitle: "分数",
    body: "`math:1/2` を選びましょう。",
    format: "markdown",
    terminology: ["分数"],
    questionChoices: [
      { id: "third", text: "3分の1" },
      { id: "half", text: "2分の1" },
    ],
  },
  { locale: "ja", links: [ref("original", question)] },
);

describe("DEV-22 exact content translations", () => {
  it("allows natural option ordering but rejects changed math, stable IDs, jurisdiction and duplicate identities", () => {
    expect(
      validateRegistry(registry([answer, question, translated])).records,
    ).toHaveLength(3);
    expect(() =>
      validateRegistry(
        registry([
          answer,
          question,
          {
            ...translated,
            data: { ...translated.data, body: "`math:1/3` を選びましょう。" },
          },
        ]),
      ),
    ).toThrow(/TRANSLATION_FORMULA/u);
    expect(() =>
      validateRegistry(
        registry([
          answer,
          question,
          {
            ...translated,
            data: {
              ...translated.data,
              questionChoices: [
                { id: "third", text: "3分の1" },
                { id: "other", text: "2分の1" },
              ],
            },
          },
        ]),
      ),
    ).toThrow(/QUESTION_TRANSLATION_IDS/u);
    expect(() =>
      validateRegistry(
        registry([
          answer,
          question,
          { ...translated, scope: { kind: "country", country: "JP" } },
        ]),
      ),
    ).toThrow(/TRANSLATION_SCOPE/u);
    expect(() =>
      validateRegistry(
        registry([
          answer,
          question,
          translated,
          { ...translated, id: "translation:duplicate-ja" },
        ]),
      ),
    ).toThrow(/DUPLICATE_TRANSLATION/u);
  });
  it("marks language-sensitive questions for instruction-only translation and keeps the tested labels", () => {
    const languageQuestion = { ...question, targetLocale: "ja" };
    expect(() =>
      validateRegistry(registry([answer, languageQuestion, translated])),
    ).toThrow(/TRANSLATION_LANGUAGE_ASSESSMENT/u);
    expect(() =>
      validateRegistry(
        registry([
          answer,
          languageQuestion,
          {
            ...translated,
            data: {
              ...translated.data,
              questionTranslation: "instruction-only",
            },
          },
        ]),
      ),
    ).toThrow(/TRANSLATION_LANGUAGE_ASSESSMENT/u);
  });
  it("rejects changed numeric quantities, signs and explicit unit symbols", () => {
    const numeric = {
      ...question,
      data: {
        ...question.data,
        prompt: "Select the result of moving -5 m at 2 m/s.",
      },
    };
    const copy = {
      ...translated,
      data: {
        ...translated.data,
        body: "−5 m を 2 m/s で移動したときの結果を選びましょう。",
      },
    };
    expect(
      validateRegistry(registry([answer, numeric, copy])).records,
    ).toHaveLength(3);
    for (const body of [
      "5 m を 2 m/s で移動",
      "−6 m を 2 m/s で移動",
      "−5 m を 2 km/h で移動",
    ])
      expect(() =>
        validateRegistry(
          registry([
            answer,
            numeric,
            { ...copy, data: { ...copy.data, body } },
          ]),
        ),
      ).toThrow(/TRANSLATION_NUMERIC_FACT/u);
  });
  it("preserves historical translations and finds the current source revision independently", () => {
    const second = addRevision(question);
    const newTranslation = addRevision(translated, {
      links: [ref("original", second)],
    });
    expect(
      validateRegistry(
        registry([answer, question, second, translated, newTranslation]),
      ).records,
    ).toHaveLength(5);
    const index = translationIndex([translated, newTranslation]);
    expect(index.get(question, "ja")?.revision).toBe(1);
    expect(index.get(second, "ja")?.revision).toBe(2);
    expect(translationReviewState(translated, question, second, false)).toBe(
      "SOURCE_REVIEW_REQUIRED",
    );
    expect(translationReviewState(translated, question, second, true)).toBe(
      "WITHDRAWN",
    );
    expect(
      publication(
        registry([answer, question, second, translated, newTranslation]),
        { id: "dev22-test", channel: "public", asOf: "2026-03-01" },
      ).records,
    ).toEqual([]);
    expect(() =>
      validateRegistry(
        registry([
          answer,
          question,
          translated,
          addRevision(translated, { locale: "fr" }),
        ]),
      ),
    ).toThrow(/TRANSLATION_REVISION/u);
  });
  it("rejects incomplete feedback, altered formula and rubric criteria without changing grading weights", () => {
    const source = record("answer-explanation:dev22", "answerExplanation", {
      body: "Find the result.",
      feedback: {
        answer: "`math:2+3=5`",
        keyIdea: "Add the parts.",
        steps: ["Add 2 and 3.", "Read the total."],
        misconceptions: [{ code: "missed", text: "Both parts are used." }],
      },
    });
    const copy = record(
      "translation:dev22-feedback-ja",
      "translation",
      {
        translatedTitle: "たし算",
        body: "答えを求めましょう。",
        terminology: ["たし算"],
        feedback: {
          answer: "`math:2+3=6`",
          keyIdea: "部分を合わせる。",
          steps: ["2 と 3 をたす。"],
          misconceptions: [{ code: "changed", text: "両方を使う。" }],
        },
      },
      { locale: "ja", links: [ref("original", source)] },
    );
    expect(() => validateRegistry(registry([source, copy]))).toThrow(
      /TRANSLATION_FEEDBACK/u,
    );
    const rubric = record("rubric:dev22", "rubric", {
      criteria: [
        { label: "Reason", weight: 2, description: "Explain why." },
        { label: "Answer", weight: 1 },
      ],
    });
    const rubricCopy = record(
      "translation:dev22-rubric-ja",
      "translation",
      {
        translatedTitle: "評価基準",
        body: "理由と答え",
        terminology: ["評価"],
        rubricLabels: [{ label: "理由" }],
      },
      { locale: "ja", links: [ref("original", rubric)] },
    );
    expect(() => validateRegistry(registry([rubric, rubricCopy]))).toThrow(
      /TRANSLATION_RUBRIC/u,
    );
  });
});

it("detects duplicate JSON keys, including escaped and nested spellings, and validates placeholders", () => {
  expect(() => parseCatalog('{"name":"A","\\u006eame":"B"}')).toThrow(
    /Duplicate/u,
  );
  expect(() => parseCatalog('{"one":{"x":"A","x":"B"}}')).toThrow(/Duplicate/u);
  expect(parseCatalog('{"one":{"x":"A"},"two":{"x":"B"}}')).toEqual({
    one: { x: "A" },
    two: { x: "B" },
  });
  expect(() =>
    checkSectionMessages(
      { group: { x: "{count} results" } },
      { group: { x: "検索結果" } },
    ),
  ).toThrow(/parameters/u);
  expect(translator("ja", {})("home")).toBe("Home");
});

it("preserves complete authored section dictionaries for every registered preview locale", () => {
  for (const locale of Object.keys(languageRegistry)) {
    const catalog = parseCatalog(
      readFileSync(
        new URL(
          `../../content/localization/sections/${locale}.json`,
          import.meta.url,
        ),
        "utf8",
      ),
    );
    expect(Object.keys(catalog).sort()).toEqual(
      Object.keys(englishSections).sort(),
    );
    checkSectionMessages(englishSections, catalog);
  }
});

it("keeps passkey, privacy and beta UI fully authored without whole-section English fallback", () => {
  for (const locale of Object.keys(languageRegistry)) {
    const sections = JSON.parse(
      readFileSync(
        new URL(
          `../../content/localization/sections/${locale}.json`,
          import.meta.url,
        ),
        "utf8",
      ),
    );
    for (const name of ["passkey", "privacy", "beta"] as const) {
      const copy = sections[name];
      expect(Object.keys(copy).sort()).toEqual(
        Object.keys(englishSections[name]).sort(),
      );
      if (locale !== "en")
        expect(copy.title).not.toBe(englishSections[name].title);
    }
  }
});

it.each([
  ["ko", "ja", "JP", "JP-13", "curriculum:japan", "2017"],
  ["ja", "ko", "KR", "KR-11", "curriculum:korea", "2022"],
  ["en", "fr", "CA", "CA-QC", "curriculum:quebec", "2010"],
  ["en", "ko", "NZ", "", "curriculum:new-zealand", "2026"],
])(
  "keeps %s UI and %s learning material independent from the selected territory and curriculum edition",
  (
    displayLocale,
    explanationLocale,
    country,
    subdivision,
    curriculumId,
    curriculumYear,
  ) => {
    const settings = {
      ...regions,
      curricula: [
        {
          id: curriculumId,
          country,
          ...(subdivision ? { subdivision } : {}),
          name: "Synthetic selection contract",
          years: [Number(curriculumYear)],
        },
      ],
    };
    const input = {
      displayLocale,
      explanationLocale,
      country,
      ...(subdivision ? { subdivision } : {}),
      curriculumId,
      curriculumYear,
    };
    expect(cleanValues(input, Object.keys(languageRegistry), settings)).toEqual(
      input,
    );
    expect(
      cleanValues(
        { ...input, displayLocale: "ar" },
        Object.keys(languageRegistry),
        settings,
      ),
    ).toEqual({ ...input, displayLocale: "ar" });
  },
);
