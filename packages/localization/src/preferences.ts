import { initialLanguage } from "../../content-schema/src/locale-policy.ts";
import languages from "../../../content/foundation/country-languages.json" with { type: "json" };
import settings from "../../../content/localization/regions.json" with { type: "json" };
import { languageRegistry } from "./routes.ts";

export const storageKey = "project-everyone:locale-preferences";
export const countryLanguages: Record<string, string[]> = languages;
export type Curriculum = {
  id: string;
  country: string;
  subdivision?: string;
  name: string;
  years: number[];
};
export const regions = settings as {
  countries: string[];
  subdivisions: Record<string, Record<string, string>>;
  curricula: Curriculum[];
};
export const userFields = [
  "displayLocale",
  "explanationLocale",
  "targetLocale",
  "supportLocale",
  "country",
  "subdivision",
  "curriculumId",
  "curriculumYear",
] as const;
export type Field = (typeof userFields)[number];
export type Values = Partial<Record<Field, string>>;
export type AutoLocale = {
  locale: string;
  source: "country" | "browser" | "default";
};
export type Preferences = {
  schemaVersion: 1;
  manual: Values;
  autoEnabled: boolean;
  automatic?: AutoLocale;
};
export const defaults = (): Preferences => ({
  schemaVersion: 1,
  manual: {},
  autoEnabled: true,
});

export function countryCode(value: unknown) {
  if (typeof value !== "string" || !/^[A-Z]{2}$/.test(value) || value === "ZZ")
    return undefined;
  return new Intl.DisplayNames(["en"], { type: "region", fallback: "none" }).of(
    value,
  )
    ? value
    : undefined;
}

export function availableCurricula(values: Values, registry = regions) {
  return registry.curricula.filter(
    (row) =>
      row.country === values.country &&
      (!row.subdivision || row.subdivision === values.subdivision),
  );
}

export function cleanValues(
  values: unknown,
  supported: string[],
  registry = regions,
) {
  const clean: Values = {};
  if (!values || typeof values !== "object") return clean;
  const source = values as Record<string, unknown>;
  for (const field of [
    "displayLocale",
    "explanationLocale",
    "targetLocale",
    "supportLocale",
  ] as const) {
    const tag = source[field];
    if (
      typeof tag === "string" &&
      (field === "displayLocale"
        ? supported.includes(tag)
        : Object.hasOwn(languageRegistry, tag))
    )
      clean[field] = tag;
  }
  const country = source.country;
  if (typeof country === "string" && registry.countries.includes(country))
    clean.country = country;
  const subdivision = source.subdivision;
  if (
    clean.country &&
    typeof subdivision === "string" &&
    Object.hasOwn(registry.subdivisions[clean.country] ?? {}, subdivision)
  )
    clean.subdivision = subdivision;
  const curriculumId = source.curriculumId;
  const curriculum = availableCurricula(clean, registry).find(
    ({ id }) => id === curriculumId,
  );
  if (curriculum) {
    clean.curriculumId = curriculum.id;
    const year = String(source.curriculumYear ?? "");
    if (curriculum.years.map(String).includes(year))
      clean.curriculumYear = year;
  }
  return clean;
}

export function readPreferences(
  raw: string | null,
  supported: string[],
): Preferences {
  try {
    const parsed = JSON.parse(raw ?? "null");
    if (!parsed || typeof parsed !== "object") return defaults();
    if (parsed.schemaVersion === 0)
      return { ...defaults(), manual: cleanValues(parsed.values, supported) };
    if (parsed.schemaVersion !== 1) return defaults();
    const { locale, source } = parsed.automatic ?? {};
    return {
      schemaVersion: 1,
      autoEnabled: parsed.autoEnabled !== false,
      manual: cleanValues(parsed.manual, supported),
      ...(supported.includes(locale) &&
      ["country", "browser", "default"].includes(source)
        ? { automatic: { locale, source } }
        : {}),
    };
  } catch {
    return defaults();
  }
}

export function languageChoice(input: {
  setting: Preferences;
  supported: string[];
  explicit?: string;
  account?: Values;
  browser?: string[];
  country?: string;
}) {
  const { setting, supported, account, browser, explicit } = input;
  const { manual, automatic } = setting;
  const result = initialLanguage({
    saved: manual.displayLocale,
    account: account?.displayLocale,
    browser,
    supported,
    countries: countryLanguages,
    country: setting.autoEnabled ? countryCode(input.country) : undefined,
  });
  const hasOverride = result.source === "saved" || result.source === "account";
  const locale =
    explicit && supported.includes(explicit)
      ? explicit
      : hasOverride
        ? result.displayLocale
        : setting.autoEnabled && automatic
          ? automatic.locale
          : result.displayLocale;
  const explanationLocale =
    manual.explanationLocale ??
    account?.explanationLocale ??
    automatic?.locale ??
    locale;
  return {
    locale,
    explanationLocale,
    source: explicit
      ? ("url" as const)
      : hasOverride
        ? result.source
        : setting.autoEnabled && automatic
          ? automatic.source
          : result.source,
  };
}

export function needsCountry(
  setting: Preferences,
  supported: string[],
  explicit?: string,
  account?: Values,
) {
  return (
    setting.autoEnabled &&
    !explicit &&
    !setting.manual.displayLocale &&
    !setting.automatic &&
    !(account?.displayLocale && supported.includes(account.displayLocale))
  );
}

export const bootstrapPath = "/api/locale-bootstrap";
export async function lookupCountry(fetcher: typeof fetch, timeout = 650) {
  const abort = new AbortController();
  const deadline = setTimeout(() => abort.abort(), timeout);
  try {
    const response = await fetcher(bootstrapPath, {
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      signal: abort.signal,
    });
    if (
      !response.ok ||
      !response.headers.get("content-type")?.startsWith("application/json")
    )
      return undefined;
    const data: unknown = await response.json();
    if (
      !data ||
      typeof data !== "object" ||
      Object.keys(data).length !== 1 ||
      !Object.hasOwn(data, "country")
    )
      return undefined;
    return countryCode((data as { country: unknown }).country);
  } catch {
    return undefined;
  } finally {
    clearTimeout(deadline);
  }
}

export function estimateBootstrapRequests(firstVisits: number, skipped = 0) {
  return Math.max(0, firstVisits - skipped);
}
