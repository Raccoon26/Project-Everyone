import { identity, questionDrawing } from "../../content-schema/src/model.ts";
import type { PublicRecord } from "../../content-schema/src/publication.ts";
import {
  translationProblems,
  originalOf,
} from "../../content-schema/src/translation.ts";

// A view of an exact approved pair. Never use a translated geometry or stale edition.
export function translatedDrawing(asset: PublicRecord, copy: PublicRecord) {
  const original = originalOf(copy);
  if (
    asset.kind !== "diagram" ||
    copy.kind !== "translation" ||
    !original ||
    identity(original) !== identity(asset) ||
    copy.locale === asset.locale ||
    translationProblems(copy, asset, () => undefined).length
  )
    return;
  const labels = questionDrawing.parse(copy.data.questionDrawing);
  const drawing = asset.data.drawing as { shapes: { label: string }[] };
  return {
    ...asset,
    locale: copy.locale,
    title: labels.caption,
    sources: [...asset.sources, ...copy.sources],
    data: {
      ...asset.data,
      alt: labels.alt,
      description: labels.description,
      caption: labels.caption,
      drawing: {
        ...drawing,
        scaleNote: labels.scaleNote,
        shapes: drawing.shapes.map((shape, i) => ({
          ...shape,
          label: labels.labels[i],
        })),
      },
    },
  } satisfies PublicRecord;
}
