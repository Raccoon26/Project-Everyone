import {
  sectionLabels,
  type SectionLabels,
} from "../navigation/section-labels.ts";
export type AccountLabels = SectionLabels<"account">;
export const accountLabels = (locale: string) =>
  sectionLabels(locale, "account");
