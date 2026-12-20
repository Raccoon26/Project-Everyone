import {
  sectionLabels,
  type SectionLabels,
} from "../navigation/section-labels.ts";
export type PrintLabels = SectionLabels<"printing">;
export const printLabels = (locale: string) =>
  sectionLabels(locale, "printing");
