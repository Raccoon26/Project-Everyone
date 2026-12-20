import {
  sectionLabels,
  type SectionLabels,
} from "../navigation/section-labels.ts";
export type OfflineMessages = SectionLabels<"offline">;
export const offlineMessages = (locale: string) =>
  sectionLabels(locale, "offline");
