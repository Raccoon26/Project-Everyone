import {
  sectionLabels,
  type SectionLabels,
} from "../navigation/section-labels.ts";
export type LabLabels = SectionLabels<"laboratory">;
export const labLabels = (locale: string) =>
  sectionLabels(locale, "laboratory");
