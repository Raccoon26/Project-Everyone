import {
  compareRegions,
  localizedRevision,
} from "../../content-schema/src/access.ts";
import type { ContentKey } from "../../content-schema/src/model.ts";
import type { PublicRecord } from "../../content-schema/src/publication.ts";
import { direction } from "./messages.ts";

export interface LearningLanguages {
  explanationLocale: string;
  targetLocale?: string;
  supportLocale?: string;
}
export interface ParallelSegment {
  id: string;
  original: { record: ContentKey; segment: string };
  equivalents: { record: ContentKey; segment: string; locale: string }[];
  terminology?: ContentKey[];
  pronunciation?: { ruby?: string; pinyin?: string; audio?: ContentKey };
}
export interface TranslationSignal {
  original: ContentKey;
  locale: string;
  state: "review-pending" | "withdrawn";
}

export function learningView(
  records: PublicRecord[],
  target: ContentKey,
  languages: LearningLanguages,
  statuses: TranslationSignal[] = [],
) {
  function pick(locale: string) {
    const resolved = localizedRevision(records, target, locale);
    if (!resolved.content)
      return { state: "unavailable" as const, revisions: resolved.revisions };
    const signal = statuses.find(
      (entry) =>
        entry.original.id === target.id &&
        entry.original.revision === target.revision &&
        entry.locale === locale,
    );
    if (resolved.state !== "original" && signal?.state === "withdrawn") {
      const original = localizedRevision(
        records,
        target,
        resolved.sourceLocale,
      );
      if (!original.content)
        return { state: "unavailable" as const, revisions: resolved.revisions };
      return {
        ...original,
        state: "withdrawn" as const,
        lang: original.content.locale,
        dir: direction(original.content.locale),
      };
    }
    const state =
      resolved.state === "original" || resolved.state === "translated"
        ? resolved.state
        : (signal?.state ??
          (statuses.some(
            (entry) =>
              entry.original.id === target.id &&
              entry.original.revision < target.revision &&
              entry.locale === locale,
          )
            ? "stale-translation"
            : resolved.state));
    return {
      ...resolved,
      state,
      lang: resolved.content.locale,
      dir: direction(resolved.content.locale),
    };
  }
  return {
    explanation: pick(languages.explanationLocale),
    target: languages.targetLocale ? pick(languages.targetLocale) : undefined,
    support: languages.supportLocale
      ? pick(languages.supportLocale)
      : undefined,
  };
}
export function regionalView(
  records: PublicRecord[],
  query: Parameters<typeof compareRegions>[1],
) {
  const found = compareRegions(records, query);
  return found.map(({ record, applicability, review }) => {
    const sensitive = ["law", "medicine", "tax", "finance"].includes(
      String(record.data.domain),
    );
    const visible = review !== "review-due" || !sensitive;
    return {
      id: record.id,
      revision: record.revision,
      scope: record.scope,
      locale: record.locale,
      dates: record.data.dates as {
        asOf: string;
        effectiveOn: string;
        endsBefore?: string;
        reviewedOn: string;
        reviewBy: string;
      },
      sources: record.sources,
      applicability,
      review,
      content: visible ? record : undefined,
    };
  });
}
