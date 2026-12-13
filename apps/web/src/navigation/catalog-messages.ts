import {
  formats,
  type MessageKey,
  type Translate,
} from "../../../../packages/localization/src/messages.ts";
import type { Entry } from "./query.ts";

export const interactiveCatalogKeys = [
  "invalidIndex",
  "truncated",
  "invalidOptions",
  "enterQuery",
  "noMatches",
  "noResults",
  "previous",
  "next",
  "courseTotal",
  "courseTotalOne",
  "resultTotal",
  "resultTotalOne",
  "pending",
  "subjects",
  "topics",
  "level0",
  "level1",
  "level2",
  "level3",
  "level4",
  "level5",
  "level6",
  "level7",
  "level8",
  "level9",
] satisfies MessageKey[];
export function entryLabel(item: Entry, t: Translate) {
  return t(
    item.kind === "course"
      ? "pending"
      : item.kind === "subject"
        ? "subjects"
        : "topics",
  );
}
export function entryLevel(level: number, locale: string, t: Translate) {
  return (
    "LEVEL " +
    formats(locale).number(level) +
    " · " +
    t(("level" + level) as MessageKey)
  );
}
