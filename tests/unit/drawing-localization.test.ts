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
import { translatedDrawing } from "../../packages/learning-engine/src/drawing-localization.ts";
import type { PublicRecord } from "../../packages/content-schema/src/publication.ts";
describe("localized media in the reader and question bank", () => {
  it("uses the linked edition, retains the original layout and combines the source credits", () => {
    const asset = {
      ...source,
      sources: [{ title: "Geometry" }],
      fingerprint: "source",
    } as unknown as PublicRecord;
    const variant = {
      ...source,
      kind: "translation",
      locale: "en",
      id: "translation:parts",
      links: [{ role: "original", target: drawing.source }],
      sources: [{ title: "Labels" }],
      data: { body: drawing.description, questionDrawing: drawing },
    } as unknown as PublicRecord;
    const view = translatedDrawing(asset, variant);
    expect(view?.locale).toBe("en");
    expect(view?.sources.map((s) => s.title)).toEqual(["Geometry", "Labels"]);
    expect(view?.data.drawing).toMatchObject({
      shapes: drawing.labels.map((label) => ({ label })),
    });
    expect(asset.data.drawing).toMatchObject({
      shapes: [{ label: "전체 7" }, { label: "부분 3" }, { label: "부분 4" }],
    });
    expect(
      translatedDrawing({ ...asset, revision: 3 }, variant),
    ).toBeUndefined();
    expect(translatedDrawing(asset, { ...variant, links: [] })).toBeUndefined();
    expect(
      translatedDrawing(asset, { ...variant, locale: asset.locale }),
    ).toBeUndefined();
  });
});
