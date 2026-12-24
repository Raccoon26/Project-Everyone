import { describe, it, expect } from "vitest";
import { translationProblems } from "../../packages/content-schema/src/translation.ts";
import type { ContentRecord } from "../../packages/content-schema/src/model.ts";

const source = {
  id: "diagram:parts",
  revision: 2,
  kind: "diagram",
  locale: "ko",
  scope: { kind: "international" },
  disciplines: ["discipline:01"],
  links: [],
  data: {
    caption: "부분과 전체",
    alt: "전체 7",
    description: "부분 3과 4",
    drawing: {
      scaleNote: "크기는 수량과 무관합니다.",
      shapes: [{ label: "전체 7" }, { label: "부분 3" }, { label: "부분 4" }],
    },
  },
} as unknown as ContentRecord;
const drawing = {
  source: { id: source.id, revision: 2 },
  caption: "The whole and its parts",
  alt: "Whole 7",
  description: "Parts 3 and 4",
  scaleNote: "Sizes do not represent quantities.",
  labels: ["Whole 7", "Part 3", "Part 4"],
};
function errors(fields: Partial<typeof drawing>) {
  const row = {
    ...source,
    id: "translation:parts",
    kind: "translation" as const,
    locale: "en",
    links: [{ role: "original", target: drawing.source }],
    data: {
      body: drawing.description,
      questionDrawing: { ...drawing, ...fields },
    },
  };
  return translationProblems(row, source, () => source).map(
    (problem) => problem.code,
  );
}
describe("fixed drawing translation", () => {
  it("accepts a complete description and preserves the exact asset", () =>
    expect(errors({})).toEqual([]));
  it.each([
    { source: { ...drawing.source, revision: 1 } },
    { labels: ["Whole 7"] },
    { labels: ["Whole 7", "Part 4", "Part 3"] },
    { alt: "Whole 8" },
    { labels: ["Whole 7", "Part 3", "Part 4 and 8"] },
    { scaleNote: "<i>scale</i>" },
  ])(
    "rejects wrong editions, missing labels, numeric changes and markup",
    (fields) => expect(errors(fields)).toContain("TRANSLATION_DRAWING"),
  );
});
