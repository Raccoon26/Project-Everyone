import {
  questionDrawing,
  identity,
  type ContentKey,
  type ContentRecord,
} from "./model.ts";
import { gradingExplanation, gradingPolicy } from "./grading.ts";
import { questionDetails } from "./questions.ts";

type RecordView = Pick<
  ContentRecord,
  | "id"
  | "revision"
  | "kind"
  | "locale"
  | "scope"
  | "data"
  | "links"
  | "targetLocale"
  | "supportLocale"
  | "disciplines"
>;
export const originalOf = (record: RecordView) =>
  record.links.find(({ role }) => role === "original")?.target;

export function translationIndex<T extends RecordView>(records: readonly T[]) {
  const exact = new Map<string, Map<string, T>>();
  for (const row of records) {
    if (row.kind !== "translation") continue;
    const original = originalOf(row);
    if (!original) continue;
    const key = identity(original);
    const group = exact.get(key) ?? new Map<string, T>();
    const previous = group.get(row.locale);
    if (!previous || row.revision > previous.revision)
      group.set(row.locale, row);
    exact.set(key, group);
  }
  return {
    variants: (target: ContentKey) => [
      ...(exact.get(identity(target))?.values() ?? []),
    ],
    get: (target: ContentKey, locale: string) =>
      exact.get(identity(target))?.get(locale),
  };
}

// Formulas embedded in the learning renderer use explicit math spans. Compare
// expressions as a multiset so natural sentence/choice order may vary.
function formulas(value: unknown): string[] {
  if (typeof value !== "string") return [];
  return [...value.matchAll(/```math\s*\n([\s\S]*?)```|`math:([^`]+)`/gu)]
    .map((match) => (match[1] ?? match[2])!.replace(/\s+/gu, ""))
    .sort();
}
function sameFormulas(a: unknown, b: unknown) {
  return JSON.stringify(formulas(a)) === JSON.stringify(formulas(b));
}

function numericalFacts(value: unknown, locale: string) {
  if (typeof value !== "string") return new Set<string>();
  const formatter = new Intl.NumberFormat(locale, { useGrouping: false });
  const digits = new Map(
    Array.from({ length: 10 }, (_, index) => [
      formatter.format(index),
      String(index),
    ]),
  );
  const decimal = formatter
    .formatToParts(1.5)
    .find(({ type }) => type === "decimal")?.value;
  let normalized = Array.from(
    value.normalize("NFKC"),
    (character) => digits.get(character) ?? character,
  )
    .join("")
    .replaceAll("−", "-")
    .replaceAll("٬", ",")
    .replaceAll("٫", ".");
  if (decimal === ",") normalized = normalized.replace(/(?<=\d),(?=\d)/gu, ".");
  normalized = normalized.replace(
    /(?<=\d)[,\u00a0\u202f](?=\d{3}(?!\d))/gu,
    "",
  );
  const facts = new Set<string>();
  for (const match of normalized.matchAll(
    /(?<![\d.])([+-]?\d+(?:\.\d+)?)(?:\s*(km\/h|m\/s2|m\/s|km|cm|mm|kg|min|Hz|°C|°F|m|s|g|K|W|A|V|J|%)(?![A-Za-z0-9/]))?/gu,
  )) {
    const number = match[1]!;
    facts.add(number);
    if (match[2]) facts.add(number + " " + match[2]);
  }
  return facts;
}

export function preservesNumericalFacts(
  source: unknown,
  translated: unknown,
  sourceLocale: string,
  locale: string,
) {
  const facts = numericalFacts(translated, locale);
  return [...numericalFacts(source, sourceLocale)].every((fact) =>
    facts.has(fact),
  );
}

export function questionTranslationMode(
  original: RecordView,
  lookup: (key: ContentKey) => RecordView | undefined,
) {
  const languageSensitive =
    Boolean(original.targetLocale) ||
    original.disciplines.includes("discipline:10") ||
    original.links.some(({ role, target }) => {
      if (role !== "grading" && role !== "gradingAlternative") return false;
      const policy = gradingPolicy.safeParse(lookup(target)?.data.policy);
      return (
        policy.success &&
        (policy.data.rule.kind === "text" ||
          (policy.data.rule.kind === "cells" &&
            policy.data.rule.slots.some(({ match }) => match === "text")))
      );
    });
  return languageSensitive ? "instruction-only" : "equivalent";
}

export function translationProblems(
  translation: RecordView,
  original: RecordView,
  lookup: (key: ContentKey) => RecordView | undefined,
) {
  const problems: { code: string; field: string; hint: string }[] = [];
  const report = (code: string, field: string, hint: string) =>
    problems.push({ code, field, hint });
  const sourceScope = original.scope;
  const scope = translation.scope;
  if (
    scope.kind !== sourceScope.kind ||
    (scope.kind !== "international" &&
      sourceScope.kind !== "international" &&
      scope.country !== sourceScope.country) ||
    (scope.kind === "subdivision" &&
      sourceScope.kind === "subdivision" &&
      scope.subdivision !== sourceScope.subdivision)
  )
    report(
      "TRANSLATION_SCOPE",
      "scope",
      "Preserve the original jurisdiction; select the language independently",
    );
  if (
    translation.targetLocale !== undefined &&
    translation.targetLocale !== original.targetLocale
  )
    report(
      "TRANSLATION_TARGET_LANGUAGE",
      "targetLocale",
      "Preserve the language being studied",
    );
  const sourceBody =
    original.data.prompt ??
    original.data.body ??
    original.data.clue ??
    original.data.summary ??
    original.data.intro ??
    original.data.response;
  if (!sameFormulas(sourceBody, translation.data.body))
    report(
      "TRANSLATION_FORMULA",
      "data.body",
      "Preserve every explicit source formula",
    );
  if (
    original.data.segment !== undefined &&
    original.data.segment !== translation.data.segment
  )
    report(
      "TRANSLATION_SEGMENT",
      "data.segment",
      "Translate the exact source segment",
    );
  if (original.kind === "question" && original.data.practice) {
    const details = questionDetails.parse(original.data.practice);
    if (
      !preservesNumericalFacts(
        sourceBody,
        translation.data.body,
        original.locale,
        translation.locale,
      )
    )
      report(
        "TRANSLATION_NUMERIC_FACT",
        "data.body",
        "Keep explicit numbers, signs and unit symbols in the source question",
      );
    for (const [field, reference] of [
      ["questionChoices", details.choices],
      ["questionFields", details.fields],
      ["questionCategories", details.categories],
    ] as const) {
      const variant = translation.data[field] as
        { id: string; text: string }[] | undefined;
      if (
        (reference?.length ?? 0) !== (variant?.length ?? 0) ||
        variant?.some(
          ({ id }) => !reference?.some((option) => option.id === id),
        )
      ) {
        report(
          "QUESTION_TRANSLATION_IDS",
          "data." + field,
          "Translate every original label using its exact option or field ID",
        );
      } else if (
        variant?.some(
          ({ id, text }) =>
            !sameFormulas(
              reference?.find((option) => option.id === id)?.text,
              text,
            ),
        )
      ) {
        report(
          "TRANSLATION_FORMULA",
          "data." + field,
          "Keep formulas attached to their stable option or field ID",
        );
      }
      if (
        variant?.some(
          ({ id, text }) =>
            !preservesNumericalFacts(
              reference?.find((option) => option.id === id)?.text,
              text,
              original.locale,
              translation.locale,
            ),
        )
      )
        report(
          "TRANSLATION_NUMERIC_FACT",
          "data." + field,
          "Preserve every explicit number, sign and unit on the matching option or field",
        );
      if (
        translation.data.questionTranslation === "instruction-only" &&
        variant?.some(
          ({ id, text }) =>
            reference?.find((option) => option.id === id)?.text !== text,
        )
      )
        report(
          "TRANSLATION_LANGUAGE_ASSESSMENT",
          "data." + field,
          "Preserve the tested option and field text when translating instructions only",
        );
    }
    if (
      questionTranslationMode(original, lookup) === "instruction-only" &&
      translation.data.questionTranslation !== "instruction-only"
    )
      report(
        "TRANSLATION_LANGUAGE_ASSESSMENT",
        "data.questionTranslation",
        "Use instruction-only translation for language-sensitive answers, keeping the tested text and answer language; otherwise create a distinct question",
      );
  } else if (
    [
      "questionChoices",
      "questionFields",
      "questionCategories",
      "questionTranslation",
    ].some((field) => translation.data[field] !== undefined)
  ) {
    report(
      "TRANSLATION_FIELD",
      "data",
      "Question fields may only translate a question",
    );
  }
  if (
    original.kind === "diagram" ||
    translation.data.questionDrawing !== undefined
  ) {
    const result = questionDrawing.safeParse(translation.data.questionDrawing);
    const asset = original;
    const geometry = asset.data.drawing as
      { scaleNote: string; shapes: { label: string }[] } | undefined;
    if (
      !result.success ||
      asset.kind !== "diagram" ||
      translation.data.body !== result.data.description ||
      identity(asset) !== identity(result.data.source) ||
      !geometry ||
      !Array.isArray(geometry.shapes) ||
      asset.data.timeline ||
      geometry.shapes.length !== result.data.labels.length ||
      [
        [asset.data.alt, result.data.alt],
        [asset.data.description, result.data.description],
        [asset.data.caption, result.data.caption],
        [geometry.scaleNote, result.data.scaleNote],
        ...geometry.shapes.map((shape, i) => [
          shape.label,
          result.data.labels[i],
        ]),
      ].some(
        ([before, after]) =>
          !sameFormulas(before, after) ||
          !preservesNumericalFacts(
            before,
            after,
            asset.locale,
            translation.locale,
          ) ||
          !preservesNumericalFacts(
            after,
            before,
            translation.locale,
            asset.locale,
          ),
      )
    )
      report(
        "TRANSLATION_DRAWING",
        "data.questionDrawing",
        "Translate every label in order on the exact single source drawing and keep its numerical facts",
      );
  }
  if (translation.data.feedback !== undefined) {
    const before = gradingExplanation.safeParse(original.data.feedback);
    const after = gradingExplanation.safeParse(translation.data.feedback);
    if (
      original.kind !== "answerExplanation" ||
      !before.success ||
      !after.success
    ) {
      report(
        "TRANSLATION_FEEDBACK",
        "data.feedback",
        "Translate the referenced structured explanation",
      );
    } else {
      const source = before.data;
      const translated = after.data;
      const groups = [
        [
          [source.answer, source.keyIdea],
          [translated.answer, translated.keyIdea],
        ],
        [source.steps, translated.steps],
        [source.alternatives ?? [], translated.alternatives ?? []],
        [
          source.review ? [source.review] : [],
          translated.review ? [translated.review] : [],
        ],
      ];
      if (
        groups.some(
          ([a, b]) =>
            a!.length !== b!.length ||
            a!.some(
              (value, index) =>
                !sameFormulas(value, b![index]) ||
                !preservesNumericalFacts(
                  value,
                  b![index],
                  original.locale,
                  translation.locale,
                ),
            ),
        )
      )
        report(
          "TRANSLATION_FEEDBACK",
          "data.feedback",
          "Keep every explanation step, answer, formula, alternative and review note",
        );
      const misconceptions = new Map(
        source.misconceptions?.map(({ code, text }) => [code, text]),
      );
      if (
        misconceptions.size !== (translated.misconceptions?.length ?? 0) ||
        translated.misconceptions?.some(
          ({ code, text }) =>
            !misconceptions.has(code) ||
            !sameFormulas(misconceptions.get(code), text) ||
            !preservesNumericalFacts(
              misconceptions.get(code),
              text,
              original.locale,
              translation.locale,
            ),
        ) ||
        new Set(translated.misconceptions?.map(({ code }) => code)).size !==
          misconceptions.size
      )
        report(
          "TRANSLATION_FEEDBACK",
          "data.feedback.misconceptions",
          "Keep distinct original misconception codes and formulas",
        );
    }
  }
  if (translation.data.rubricLabels !== undefined) {
    const criteria = original.data.criteria as
      { label: string; description?: string }[] | undefined;
    const labels = translation.data.rubricLabels as {
      label: string;
      description?: string;
    }[];
    if (
      original.kind !== "rubric" ||
      !criteria ||
      labels.length !== criteria.length ||
      labels.some(
        (label, index) =>
          Boolean(label.description) !==
            Boolean(criteria[index]?.description) ||
          !sameFormulas(criteria[index]?.description, label.description) ||
          !preservesNumericalFacts(
            criteria[index]?.description,
            label.description,
            original.locale,
            translation.locale,
          ),
      )
    )
      report(
        "TRANSLATION_RUBRIC",
        "data.rubricLabels",
        "Translate every rubric criterion in its original order; weights are inherited",
      );
  }
  return problems;
}

export function translationReviewState(
  translation: ContentRecord,
  original: ContentRecord | undefined,
  latest: ContentRecord | undefined,
  withdrawn: boolean,
) {
  if (
    withdrawn ||
    translation.state === "WITHDRAWN" ||
    original?.state === "WITHDRAWN"
  )
    return "WITHDRAWN";
  if (!original || !latest || latest.revision > original.revision)
    return "SOURCE_REVIEW_REQUIRED";
  return translation.state;
}
