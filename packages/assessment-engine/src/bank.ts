import { sha256 } from "../../content-schema/src/canonical.ts";
import {
  questionDrawing,
  identity,
  type ContentKey,
} from "../../content-schema/src/model.ts";
import {
  generatorDetails,
  questionDetails,
} from "../../content-schema/src/questions.ts";
import { questionSignature } from "./signature.ts";
import type { PublicRecord } from "../../content-schema/src/publication.ts";
import { hasInvalidFormula } from "../../learning-engine/src/blocks.ts";
import type { Facets, Prompt, QuestionRow, Rule } from "./contracts.ts";
import {
  translationIndex,
  translationProblems,
} from "../../content-schema/src/translation.ts";

export type Fixed = {
  row: QuestionRow;
  prompts: Prompt[];
  stimulus?: PublicRecord;
  sources: PublicRecord["sources"];
  media: PublicRecord[];
  localizedDrawings?: Record<string, PublicRecord>;
};
type FacetName = "topic" | "course" | "unit" | "curriculum" | "exam";
const link = (record: PublicRecord, role: string) =>
  record.links.filter((item) => item.role === role).map((item) => item.target);
function union(keys: ContentKey[]) {
  return [...new Map(keys.map((key) => [identity(key), key])).values()];
}
export function buildBank(records: PublicRecord[], asOf: string) {
  const exact = new Map(records.map((record) => [identity(record), record]));
  const latest = new Map<string, PublicRecord>();
  const translations = translationIndex(records);
  const linkedUnits = new Map<string, ContentKey[]>();
  const linkedCourses = new Map<string, ContentKey[]>();
  const kindOf = (key: ContentKey) => exact.get(identity(key));
  for (const record of records) {
    if ((latest.get(record.id)?.revision ?? 0) < record.revision)
      latest.set(record.id, record);
    if (record.kind === "unit" || record.kind === "course") {
      const mapping = record.kind === "unit" ? linkedUnits : linkedCourses;
      for (const target of link(
        record,
        record.kind === "unit" ? "question" : "units",
      )) {
        const group = mapping.get(identity(target)) ?? [];
        group.push({ id: record.id, revision: record.revision });
        mapping.set(identity(target), group);
      }
    }
  }
  const result: Fixed[] = [];
  const rules: Rule[] = [];
  const highRisk = new Set([
    "discipline:16",
    "discipline:17",
    "discipline:finance",
    "discipline:tax",
  ]);
  function mediaFor(record?: PublicRecord) {
    if (!record) return [];
    return link(record, "media").flatMap((target) => {
      const media = kindOf(target);
      if (!media) return [];
      if (media.kind !== "mediaReference") return [media];
      if (
        !["prompt", "choice"].includes(String(media.data.placement ?? "prompt"))
      )
        return [];
      const selected = link(media, "media").flatMap((key) => kindOf(key) ?? []);
      return selected;
    });
  }

  for (const record of latest.values()) {
    if (record.kind !== "question" && record.kind !== "questionGenerator")
      continue;
    if (record.kind === "question" && record.data.practice === undefined)
      continue;
    const key = { id: record.id, revision: record.revision };
    const facet = (name: FacetName) => link(record, name);
    const details =
      record.kind === "question"
        ? questionDetails.parse(record.data.practice)
        : undefined;
    const generator =
      record.kind === "questionGenerator"
        ? generatorDetails.parse(record.data)
        : undefined;
    const type = (record.data.type ?? generator?.type) as Facets["type"];
    if (details?.mode === "restricted") continue;
    if (details?.validity) {
      const date = details.validity;
      if (
        asOf < date.effectiveOn ||
        asOf < date.reviewedOn ||
        (date.endsBefore && asOf >= date.endsBefore) ||
        asOf >= date.reviewBy
      )
        continue;
    }
    if (!details?.validity && record.disciplines.some((id) => highRisk.has(id)))
      continue;
    const units = union([
      ...facet("unit"),
      ...(linkedUnits.get(identity(key)) ?? []),
    ]);
    const courses = union([
      ...facet("course"),
      ...units.flatMap((unit) => linkedCourses.get(identity(unit)) ?? []),
    ]);
    const topics = union([
      ...facet("topic"),
      ...courses.flatMap((key) => {
        const course = kindOf(key);
        return course ? link(course, "topic") : [];
      }),
    ]);
    const facets = {
      disciplines: record.disciplines,
      topics,
      concepts: link(record, "concept"),
      objectives: link(record, "objective"),
      prerequisites: link(record, "prerequisite"),
      courses,
      units,
      curricula: facet("curriculum"),
      exams: facet("exam"),
      scope: record.scope,
      locale: record.locale,
      level: (details ?? generator)!.level,
      difficulty: (details ?? generator)!.difficulty,
      type,
    };
    if (generator) {
      rules.push({ key, data: generator, title: record.title, facets });
      continue;
    }
    const stimulusKey = link(record, "stimulus")[0];
    const stimulus = stimulusKey && kindOf(stimulusKey);
    const body = String(record.data.prompt);
    if (
      (record.data.format === "markdown" && hasInvalidFormula(body)) ||
      (stimulus?.data.format === "markdown" &&
        hasInvalidFormula(String(stimulus.data.body)))
    )
      throw new Error("Invalid required question formula: " + identity(key));
    const media = [
      ...new Map(
        [...mediaFor(stimulus), ...mediaFor(record)].map((item) => [
          identity(item),
          item,
        ]),
      ).values(),
    ];
    const signature = sha256(
      questionSignature({
        type,
        prompt: body,
        choices: details?.choices,
        fields: details?.fields,
        categories: details?.categories,
        stimulus: stimulus ? String(stimulus.data.body) : undefined,
        media: media.map(identity),
      }),
    );
    const base: Prompt = {
      key,
      type,
      locale: record.locale,
      title: record.title,
      prompt: body,
      format: record.data.format === "markdown" ? "markdown" : "text",
      choices: details?.choices,
      fields: details?.fields,
      categories: details?.categories,
      unitLabel: details?.unitLabel,
      grading: link(record, "grading")[0],
      targetLocale: record.targetLocale,
      supportLocale: record.supportLocale,
    };
    const variants = translations.variants(key);
    const prompts = [base];
    const localizedDrawings: Record<string, PublicRecord> = {};
    for (const variant of variants) {
      if (prompts.some(({ locale }) => locale === variant.locale)) continue;
      if (translationProblems(variant, record, kindOf).length) continue;
      const translated = String(variant.data.body);
      if (hasInvalidFormula(translated))
        throw new Error(
          "Invalid translated question formula: " + identity(variant),
        );
      if (
        media.length === 1 &&
        media[0]!.kind === "diagram" &&
        media[0]!.data.drawing &&
        !stimulus
      ) {
        const asset = media[0]!;
        const localized = translations.get(asset, variant.locale);
        if (
          localized &&
          !translationProblems(localized, asset, kindOf).length
        ) {
          const copy = questionDrawing.parse(localized.data.questionDrawing);
          const drawing = asset.data.drawing as { shapes: { label: string }[] };
          localizedDrawings[variant.locale] = {
            ...asset,
            locale: variant.locale,
            title: copy.caption,
            data: {
              ...asset.data,
              alt: copy.alt,
              description: copy.description,
              caption: copy.caption,
              drawing: {
                ...drawing,
                scaleNote: copy.scaleNote,
                shapes: drawing.shapes.map((shape, i) => ({
                  ...shape,
                  label: copy.labels[i],
                })),
              },
            },
          };
        }
      }
      prompts.push({
        ...base,
        translation: { id: variant.id, revision: variant.revision },
        locale: variant.locale,
        title: String(variant.data.translatedTitle),
        prompt: translated,
        format: variant.data.format === "markdown" ? "markdown" : "text",
        choices: variant.data.questionChoices as Prompt["choices"],
        fields: variant.data.questionFields as Prompt["fields"],
        categories: variant.data.questionCategories as Prompt["categories"],
      });
    }
    result.push({
      row: {
        key,
        title: record.title,
        facets,
        signature,
        stimulus: stimulusKey,
        misconceptions: link(record, "misconception")
          .map(({ id }) => id)
          .filter((id) => id.length <= 40),
        translations: prompts.slice(1).map(({ locale }) => locale),
      },
      prompts,
      stimulus,
      sources: record.sources,
      media,
      ...(Object.keys(localizedDrawings).length ? { localizedDrawings } : {}),
    });
  }
  return {
    fixed: result,
    rules,
    labels: Object.fromEntries(
      [...latest.values()]
        .filter((row) =>
          [
            "discipline",
            "topic",
            "course",
            "unit",
            "curriculum",
            "exam",
            "examFramework",
          ].includes(row.kind),
        )
        .map(({ id, title }) => [id, title]),
    ),
  };
}
