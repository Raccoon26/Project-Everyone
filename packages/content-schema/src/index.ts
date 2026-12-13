import { z } from "zod";

const id = z.string().regex(/^[a-z][a-z0-9-]*:[a-z0-9][a-z0-9-]*$/);
const countryCode = z.string().regex(/^[A-Z]{2}$/);
const regionCode = z.string().regex(/^[A-Z]{2}(?:-[A-Z0-9]{1,3})?$/);
const revision = z.number().int().positive();
const reference = z.strictObject({
  id,
  revision,
  relation: z.enum(["related", "prerequisite", "contains", "translationOf"]),
});
const record = z.strictObject({
  id,
  revision,
  kind: z.enum(["concept", "unit", "course", "question", "experiment"]),
  title: z.string().trim().min(1),
  locale: z.string().min(1),
  scope: z.enum(["international", "country", "region"]),
  region: regionCode.optional(),
  disciplines: z.array(id).min(1),
  level: z.number().int().min(0).max(9),
  state: z.enum(["draft", "public"]),
  risk: z.enum(["standard", "high"]),
  review: z
    .strictObject({
      revision,
      accuracy: z.literal(true),
      sourcesAndRights: z.literal(true),
      accessibility: z.literal(true),
      approved: z.literal(true),
      translation: z.literal(true).optional(),
      expert: z.literal(true).optional(),
    })
    .optional(),
  references: z.array(reference),
});
const registry = z.strictObject({
  schemaVersion: z.literal(1),
  disciplines: z
    .array(z.strictObject({ id, name: z.string().trim().min(1) }))
    .min(1),
  locales: z.array(z.string()).min(1),
  regions: z.array(
    z.strictObject({ code: regionCode, parent: countryCode.optional() }),
  ),
  settings: z.strictObject({
    displayLocale: z.string(),
    explanationLocale: z.string(),
    targetLocale: z.string().optional(),
    supportLocale: z.string().optional(),
    country: countryCode.optional(),
    subdivision: regionCode.optional(),
  }),
  records: z.array(record),
});
export type FoundationRegistry = z.infer<typeof registry>;

function unique<T>(
  items: T[],
  key: (item: T) => string,
  label: string,
): Map<string, T> {
  const index = new Map<string, T>();
  for (const item of items) {
    const value = key(item);
    if (index.has(value)) throw new Error(`Duplicate ${label}: ${value}`);
    index.set(value, item);
  }
  return index;
}

export function validateFoundationRegistry(input: unknown): FoundationRegistry {
  const data = registry.parse(input);
  const disciplines = unique(
    data.disciplines,
    (item) => item.id,
    "discipline ID",
  );
  const locales = unique(data.locales, (locale) => locale, "locale");
  const regions = unique(data.regions, (region) => region.code, "region");
  const records = unique(
    data.records,
    (item) => item.id + "@" + item.revision,
    "content ID and revision",
  );
  const recordIds = new Set(data.records.map(({ id }) => id));

  for (const locale of locales.keys()) {
    if (Intl.getCanonicalLocales(locale)[0] !== locale)
      throw new Error(`Non-canonical locale: ${locale}`);
  }

  for (const { code, parent } of regions.values()) {
    if (code.includes("-")) {
      if (!parent || !regions.has(parent) || !code.startsWith(parent + "-")) {
        throw new Error(`Invalid parent for region: ${code}`);
      }
    } else if (parent) {
      throw new Error(`Country cannot have a parent: ${code}`);
    }
  }

  const {
    displayLocale,
    explanationLocale,
    targetLocale,
    supportLocale,
    country,
    subdivision,
  } = data.settings;
  for (const locale of [
    displayLocale,
    explanationLocale,
    targetLocale,
    supportLocale,
  ]) {
    if (locale !== undefined && !locales.has(locale))
      throw new Error(`Unknown locale: ${locale}`);
  }
  if (country && !regions.has(country))
    throw new Error(`Unknown country: ${country}`);
  if (
    subdivision &&
    (!country || regions.get(subdivision)?.parent !== country)
  ) {
    throw new Error(
      `Subdivision does not belong to selected country: ${subdivision}`,
    );
  }

  for (const item of records.values()) {
    if (!locales.has(item.locale))
      throw new Error(`Unknown locale: ${item.locale}`);
    for (const discipline of item.disciplines) {
      if (!disciplines.has(discipline))
        throw new Error(`Unknown discipline: ${discipline}`);
    }
    const region = item.region ? regions.get(item.region) : undefined;
    const scope = region
      ? region.parent
        ? "region"
        : "country"
      : "international";
    if (scope !== item.scope || (item.region && !region)) {
      throw new Error(`Invalid territorial scope: ${item.id}`);
    }

    for (const ref of item.references) {
      const target = records.get(ref.id + "@" + ref.revision);
      if (!recordIds.has(ref.id))
        throw new Error(`Missing reference: ${ref.id}`);
      if (ref.id === item.id) throw new Error(`Self reference: ${ref.id}`);
      if (!target) throw new Error(`Reference revision mismatch: ${ref.id}`);
      if (item.state === "public" && target.state !== "public") {
        throw new Error(
          `Public content references unpublished content: ${ref.id}`,
        );
      }
    }

    if (item.state === "public") {
      const review = item.review;
      const translated = item.references.some(
        (ref) => ref.relation === "translationOf",
      );
      if (
        !review ||
        review.revision !== item.revision ||
        (translated && !review.translation) ||
        (item.risk === "high" && !review.expert)
      ) {
        throw new Error(`Unverified publication: ${item.id}`);
      }
    }
  }

  return data;
}
