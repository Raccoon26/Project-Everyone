import {
  sectionLabels,
  type SectionLabels,
} from "../navigation/section-labels.ts";
export type SyncLabels = SectionLabels<"sync">;
export const syncLabels = (locale: string) => sectionLabels(locale, "sync");
