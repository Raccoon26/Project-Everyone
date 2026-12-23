import {
  sectionLabels,
  type SectionLabels,
} from "../navigation/section-labels.ts";

export const betaLabels = (locale: string) => sectionLabels(locale, "beta");
export type BetaLabels = SectionLabels<"beta">;
