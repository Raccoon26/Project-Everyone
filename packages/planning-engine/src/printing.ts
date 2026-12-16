import type { ContentKey } from "../../content-schema/src/model.ts";
import {
  keyText,
  type Locator,
  type QuestionRow,
} from "../../assessment-engine/src/contracts.ts";
import { seeded, shuffle } from "../../assessment-engine/src/random.ts";

export type PrintUnit = {
  key: ContentKey;
  course: ContentKey;
  title: string;
  courseTitle: string;
  locale: string;
  discipline: string[];
  curricula: ContentKey[];
  territory?: string;
  level?: number;
  kind: "unit" | "concept";
  file: Locator;
};
export type PrintCatalog = {
  version: 1;
  release: string;
  chapters: Record<string, Locator[]>;
  disciplines: { id: string; title: string }[];
};
export type Paper = "a4" | "letter";
export const sheetLimit = 200;
export const pointsLimit = 100_000;

export function selectQuestions(
  rows: QuestionRow[],
  count: number,
  seed: number,
) {
  if (
    !Number.isInteger(count) ||
    count < 1 ||
    count > sheetLimit ||
    !Number.isInteger(seed) ||
    seed < 0 ||
    seed > 0xffffffff
  )
    throw new RangeError("Invalid question count or seed");
  const ordered = rows
    .slice()
    .sort((a, b) => keyText(a.key).localeCompare(keyText(b.key), "en"));
  const used = new Set<string>();
  const unique = ordered.filter((row) => {
    if (used.has(row.key.id) || used.has(row.signature)) return false;
    used.add(row.key.id);
    used.add(row.signature);
    return true;
  });
  return shuffle(unique, seeded(seed)(0, 0xffffffff)).slice(0, count);
}

export function sheetTotal(questions: QuestionRow[], points: number[]) {
  if (
    !questions.length ||
    questions.length > sheetLimit ||
    questions.length !== points.length
  )
    throw new Error("Invalid question count");
  if (
    new Set(questions.map(({ key }) => key.id)).size !== questions.length ||
    new Set(questions.map(({ signature }) => signature)).size !==
      questions.length
  )
    throw new Error("Duplicate question or content signature");
  const cents = points.map((value) => Math.round(value * 100));
  if (
    points.some(
      (value, index) =>
        !Number.isFinite(value) ||
        value < 0.01 ||
        value > pointsLimit ||
        Math.abs(value * 100 - cents[index]!) > 1e-7,
    )
  )
    throw new Error("Invalid points allocation");
  return cents.reduce((total, value) => total + value, 0) / 100;
}
