import { readdirSync, readFileSync } from "node:fs";
import { checkCountryLanguages } from "../packages/content-schema/src/access.ts";
import {
  checkMessages,
  checkSectionMessages,
  parseCatalog,
  direction,
  messageKeys,
} from "../packages/localization/src/messages.ts";
import {
  countryLanguages,
  regions,
} from "../packages/localization/src/preferences.ts";
import {
  initialReleaseLanguages,
  languageRegistry,
  publishedLanguages,
} from "../packages/localization/src/routes.ts";
import releasePolicy from "../content/localization/release-policy.json" with { type: "json" };
import legacy from "../content/foundation/registry.json" with { type: "json" };
import contract from "../infrastructure/locale-bootstrap/contract.json" with { type: "json" };
import terminology from "../content/localization/terminology.json" with { type: "json" };
import { projectCloudflareAccountId } from "./cloudflare-account.ts";
import assert from "node:assert/strict";
const urls = new URL("../content/localization/messages/", import.meta.url);
const tags = Object.keys(languageRegistry);
const governedKeys = new Set<string>();
assert.equal(terminology.schemaVersion, 1);
for (const term of terminology.terms) {
  assert.deepEqual(Object.keys(term.preferred).sort(), [...tags].sort());
  assert(term.context.trim(), `Missing context: ${term.id}`);
  for (const key of term.messageKeys) {
    assert(
      messageKeys.some((message) => message === key),
      key,
    );
    assert(!governedKeys.has(key), `Overlapping terminology: ${key}`);
    governedKeys.add(key);
  }
}
checkCountryLanguages(countryLanguages, tags);
assert(
  legacy.locales.every((tag) => Object.hasOwn(languageRegistry, tag)),
  "Keep all original locale candidates",
);
assert.equal(new Set(regions.countries).size, regions.countries.length);
for (const [country, divisions] of Object.entries(regions.subdivisions)) {
  assert(regions.countries.includes(country));
  assert(
    Object.keys(divisions).every((code) => code.startsWith(country + "-")),
  );
}
assert.deepEqual(
  readdirSync(urls).sort(),
  tags.map((tag) => tag + ".json").sort(),
);
for (const locale of tags) {
  assert.equal(new Intl.Locale(locale).baseName, locale);
  const catalog = parseCatalog(
    readFileSync(new URL(locale + ".json", urls), "utf8"),
  );
  checkMessages(catalog, true);
  // These authored instructions describe a machine-parsed input format.
  // Localize the explanation but retain the ASCII separators, date and zero.
  assert(
    String(catalog.plExceptions).includes("YYYY-MM-DD="),
    `Date exception format changed: ${locale}`,
  );
  assert(
    (String(catalog.plSection).match(/,/gu) ?? []).length >= 5 &&
      String(catalog.plSection).includes("="),
    `Assessment section format changed: ${locale}`,
  );
  assert(
    String(catalog.plTime).includes("0"),
    `Unlimited time value changed: ${locale}`,
  );
  const pluralCategories = new Intl.PluralRules(locale).resolvedOptions()
    .pluralCategories;
  if (
    pluralCategories.some(
      (category) => category !== "one" && category !== "other",
    )
  ) {
    // The current catalog pager has two forms. Use neutral quantity phrasing for
    // locales with additional plural categories until they have richer forms.
    assert.equal(
      catalog.courseTotal,
      catalog.courseTotalOne,
      `Course count needs neutral phrasing: ${locale}`,
    );
    assert.equal(
      catalog.resultTotal,
      catalog.resultTotalOne,
      `Result count needs neutral phrasing: ${locale}`,
    );
  }
  for (const term of terminology.terms) {
    const preferred = (term.preferred as Record<string, string>)[locale];
    assert(
      preferred?.trim(),
      `Missing preferred wording: ${term.id}/${locale}`,
    );
    for (const key of term.messageKeys)
      assert.equal(
        catalog[key],
        preferred,
        `Terminology drift: ${locale}/${key}`,
      );
  }
}
const sectionDirectory = new URL(
  "../content/localization/sections/",
  import.meta.url,
);
const englishSections = parseCatalog(
  readFileSync(new URL("en.json", sectionDirectory), "utf8"),
);
function sectionValue(catalog: Record<string, unknown>, key: string): unknown {
  return key
    .split(".")
    .reduce<unknown>(
      (value, part) =>
        value && typeof value === "object" && Object.hasOwn(value, part)
          ? (value as Record<string, unknown>)[part]
          : undefined,
      catalog,
    );
}
const governedSectionKeys = new Set<string>();
for (const term of terminology.terms) {
  if (!("sectionKeys" in term) || !term.sectionKeys) continue;
  for (const key of term.sectionKeys) {
    assert.equal(
      typeof sectionValue(englishSections, key),
      "string",
      `Unknown section term: ${key}`,
    );
    assert(!governedSectionKeys.has(key), `Overlapping section term: ${key}`);
    governedSectionKeys.add(key);
  }
}
const sectionCount = (section: Record<string, unknown>): number =>
  Object.values(section).reduce<number>(
    (sum, value) =>
      sum +
      (typeof value === "string"
        ? 1
        : sectionCount(value as Record<string, unknown>)),
    0,
  );
const coverage = new Map<string, number>();
for (const file of readdirSync(sectionDirectory)) {
  const tag = file.replace(/\.json$/u, "");
  assert(
    tags.includes(tag) && file === tag + ".json",
    "Register the section language",
  );
  const sections = parseCatalog(
    readFileSync(new URL(file, sectionDirectory), "utf8"),
  );
  assert(Object.hasOwn(sections, "search"), `Missing search section: ${tag}`);
  for (const term of terminology.terms) {
    if (!("sectionKeys" in term) || !term.sectionKeys) continue;
    for (const key of term.sectionKeys) {
      if (!Object.hasOwn(sections, key.split(".")[0]!)) continue;
      assert.equal(
        sectionValue(sections, key),
        (term.preferred as Record<string, string>)[tag],
        `Section terminology drift: ${tag}/${key}`,
      );
    }
  }
  for (const [name, copy] of Object.entries(sections)) {
    const original = englishSections[name];
    assert(
      original &&
        typeof copy === "object" &&
        copy !== null &&
        !Array.isArray(copy),
      "Register the section and its messages",
    );
    checkSectionMessages(
      original as Record<string, unknown>,
      copy as Record<string, unknown>,
      name + ".",
    );
  }
  // Field identifiers in the registration JSON and the blank print fields are
  // functional literals, not translatable keys or actual student data.
  const batch = sectionValue(sections, "editorial.batch");
  assert(typeof batch === "string");
  for (const member of ["records", "sources", "licenses", "rights"])
    assert(
      batch.includes(member),
      `Missing registration field ${tag}/${member}`,
    );
  const nameLine = sectionValue(sections, "printing.nameLine");
  assert(typeof nameLine === "string");
  assert.deepEqual(
    nameLine.match(/_+/gu),
    ["____________________", "____________________"],
    `Blank print fields changed: ${tag}`,
  );
  coverage.set(tag, sectionCount(sections));
}
assert.equal(
  coverage.size,
  tags.length,
  "Every candidate has a search dictionary",
);
for (const tag of tags)
  assert.equal(
    coverage.get(tag),
    sectionCount(englishSections),
    `Every UI language candidate has the full section dictionaries: ${tag}`,
  );
for (const tag of tags) {
  assert.equal(direction(tag), languageRegistry[tag]?.direction);
  assert.equal(Intl.NumberFormat.supportedLocalesOf([tag]).length, 1);
  assert.equal(Intl.DateTimeFormat.supportedLocalesOf([tag]).length, 1);
}
const usages = new URL("../apps/web/src/", import.meta.url);
const source =
  [usages, new URL("../packages/design-system/src/", import.meta.url)]
    .flatMap((root) => {
      return readdirSync(root, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && /\.(ts|astro)$/u.test(entry.name))
        .map((entry) =>
          readFileSync(entry.parentPath + "/" + entry.name, "utf8"),
        );
    })
    .join("\n") +
  readFileSync(
    new URL("../packages/localization/src/messages.ts", import.meta.url),
    "utf8",
  ) +
  readFileSync(
    new URL("../packages/localization/src/preferences.ts", import.meta.url),
    "utf8",
  ) +
  readFileSync(
    new URL("../packages/content-schema/src/access.ts", import.meta.url),
    "utf8",
  );
for (const key of messageKeys) {
  assert(
    source.includes('"' + key + '"'),
    "Unused localization message: " + key,
  );
}
assert(publishedLanguages.includes("en"), "English fallback must be available");
assert.deepEqual(initialReleaseLanguages, ["ko", "ja", "en"]);
assert.deepEqual(
  releasePolicy.newEducationAuthoringLanguages,
  initialReleaseLanguages,
);
assert(initialReleaseLanguages.every((tag) => tags.includes(tag)));
assert(
  publishedLanguages.every((tag) => initialReleaseLanguages.includes(tag)),
);
assert.equal(
  releasePolicy.expansionContentProduction,
  "PAUSED_UNTIL_USER_DIRECTION",
);
assert.equal(
  releasePolicy.questionLanguageVersionMilestone,
  releasePolicy.questionMilestone * initialReleaseLanguages.length,
);
for (const tag of publishedLanguages)
  assert.notEqual(
    languageRegistry[tag]?.review,
    "pending",
    "Pending review cannot be served as product UI",
  );
assert.equal(contract.account_id, projectCloudflareAccountId);
assert.deepEqual(contract.assets.run_worker_first, ["/api/locale-bootstrap"]);
assert(!contract.assets.run_worker_first.some((path) => path.includes("*")));
console.log(
  `Localization: ${tags.length} complete dictionaries x ${messageKeys.length} message keys, ${publishedLanguages.length} product UI languages, ${Object.keys(countryLanguages).length} country mappings, ${regions.countries.length} selectable countries`,
);
console.log(
  `Section localization: ${sectionCount(englishSections)} keys in ${Object.keys(englishSections).length} sections; ${[...coverage].map(([tag, count]) => `${tag}=${count}`).join(", ")}; no missing section keys.`,
);
console.log(
  `Terminology: ${terminology.terms.length} contextual entries, ${governedKeys.size} common and ${governedSectionKeys.size} section UI keys across ${tags.length} language candidates`,
);
