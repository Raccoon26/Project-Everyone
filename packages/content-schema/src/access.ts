import {
  countryCode,
  historySchema,
  identity,
  localeCode,
  type ContentKey,
  type ContentRecord,
  type Registry,
} from "./model.ts";
import { indexRecords, isWithdrawn, regionalDates } from "./validation.ts";
import type { PublicRecord } from "./publication.ts";

export function resolveLearningEvent(registry: Registry, input: unknown) {
  const event = historySchema.parse(input);
  const { exact, history } = indexRecords(registry.records);
  function locate(target: ContentKey) {
    const tombstone = registry.tombstones.find(
      (entry) =>
        entry.id === target.id &&
        (entry.revision === undefined || entry.revision === target.revision),
    );
    const replacement = registry.replacements.find(
      (entry) => identity(entry.from) === identity(target),
    )?.to;
    const newer = history
      .get(target.id)
      ?.findLast(
        (item) =>
          item.revision > target.revision &&
          !["ARCHIVED", "WITHDRAWN"].includes(item.state) &&
          !isWithdrawn(registry, item),
      );
    const current =
      replacement ?? (newer && { id: newer.id, revision: newer.revision });
    if (tombstone)
      return {
        state: "withdrawn" as const,
        target,
        current,
        reason: tombstone.reason,
      };
    const original = exact.get(identity(target));
    return {
      state: original ? ("retained" as const) : ("unavailable" as const),
      target,
      current,
      impact: newer?.impact,
    };
  }
  return {
    event,
    content: locate({ id: event.contentId, revision: event.contentRevision }),
    question:
      event.questionId && event.questionRevision
        ? locate({ id: event.questionId, revision: event.questionRevision })
        : undefined,
  };
}

export function localizedRevision(
  records: PublicRecord[],
  target: ContentKey,
  locale: string,
) {
  const original = records.find((item) => identity(item) === identity(target));
  const revisions = records
    .filter((item) => item.id === target.id)
    .map((item) => item.revision)
    .sort((a, b) => b - a);
  if (!original) return { state: "unavailable" as const, revisions };
  if (original.locale === locale)
    return {
      state: "original" as const,
      content: original,
      sourceLocale: original.locale,
      revisions,
    };
  const candidates = records.filter(
    (item) =>
      item.kind === "translation" &&
      item.locale === locale &&
      item.links.some(
        (link) => link.role === "original" && link.target.id === target.id,
      ),
  );
  const translated = candidates
    .filter((item) =>
      item.links.some((link) => identity(link.target) === identity(target)),
    )
    .sort((a, b) => b.revision - a.revision)[0];
  if (translated)
    return {
      state: "translated" as const,
      content: translated,
      sourceLocale: original.locale,
      revisions,
    };
  return {
    state: candidates.length
      ? ("stale-translation" as const)
      : ("unsupported-locale" as const),
    content: original,
    sourceLocale: original.locale,
    revisions,
  };
}

export function regionalStatus(
  record: Pick<ContentRecord, "data">,
  asOf: string,
) {
  const value = regionalDates(record);
  return {
    applicability:
      asOf < value.effectiveOn
        ? ("scheduled" as const)
        : value.endsBefore && asOf >= value.endsBefore
          ? ("expired" as const)
          : ("effective" as const),
    review:
      asOf >= value.reviewBy
        ? ("review-due" as const)
        : ("within-review-period" as const),
  };
}

export function compareRegions(
  records: PublicRecord[],
  query: {
    asOf: string;
    country: string;
    subdivision?: string;
    domain?: string;
  },
) {
  return records
    .filter(
      (record) =>
        record.kind === "regionalContent" &&
        record.scope.kind !== "international" &&
        record.scope.country === query.country &&
        (record.scope.kind === "country" ||
          record.scope.subdivision === query.subdivision) &&
        (!query.domain || record.data.domain === query.domain) &&
        String((record.data.dates as { asOf: string }).asOf) <= query.asOf,
    )
    .map((record) => ({ record, ...regionalStatus(record, query.asOf) }));
}

export function initialLanguage(input: {
  saved?: string;
  account?: string;
  country?: string;
  browser?: string[];
  supported: string[];
  countries: Record<string, string[]>;
}) {
  const supported = new Set(
    input.supported.filter((locale) => localeCode.safeParse(locale).success),
  );
  const explicit = (candidate?: string) =>
    candidate && supported.has(candidate) ? candidate : undefined;
  function browserMatch(value: string, choices: Set<string>) {
    try {
      const tag = new Intl.Locale(value);
      if (choices.has(tag.baseName)) return tag.baseName;
      const script = tag.maximize().script;
      return [...choices].find((choice) => {
        const other = new Intl.Locale(choice).maximize();
        return other.language === tag.language && other.script === script;
      });
    } catch {
      return undefined;
    }
  }
  const saved = explicit(input.saved);
  const account = explicit(input.account);
  const region =
    input.country &&
    /^[A-Z]{2}$/.test(input.country) &&
    Object.hasOwn(input.countries, input.country)
      ? (input.countries[input.country] ?? []).filter((locale) =>
          supported.has(locale),
        )
      : [];
  const preferred = input.browser ?? [];
  const local =
    preferred.map((tag) => browserMatch(tag, new Set(region))).find(Boolean) ??
    region[0];
  const browser = preferred
    .map((tag) => browserMatch(tag, supported))
    .find(Boolean);
  const picked = saved ?? account ?? local ?? browser ?? "en";
  return {
    displayLocale: picked,
    explanationLocale: picked,
    source: saved
      ? ("saved" as const)
      : account
        ? ("account" as const)
        : local
          ? ("country" as const)
          : browser
            ? ("browser" as const)
            : ("default" as const),
  };
}

export function checkCountryLanguages(input: unknown, locales: string[]) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new Error("Use a country-to-languages object");
  for (const [country, languages] of Object.entries(input)) {
    if (
      !countryCode.safeParse(country).success ||
      !Array.isArray(languages) ||
      !languages.length ||
      new Set(languages).size !== languages.length ||
      languages.some(
        (locale: unknown) =>
          typeof locale !== "string" || !locales.includes(locale),
      )
    ) {
      throw new Error(
        "Register distinct supported locale candidates for " + country,
      );
    }
  }
}
