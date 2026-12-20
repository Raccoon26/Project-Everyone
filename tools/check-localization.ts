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
  languageRegistry,
  publishedLanguages,
} from "../packages/localization/src/routes.ts";
import legacy from "../content/foundation/registry.json" with { type: "json" };
import contract from "../infrastructure/locale-bootstrap/contract.json" with { type: "json" };
import { projectCloudflareAccountId } from "./cloudflare-account.ts";
import assert from "node:assert/strict";
const urls = new URL("../content/localization/messages/", import.meta.url);
const tags = Object.keys(languageRegistry);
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
  checkMessages(
    parseCatalog(readFileSync(new URL(locale + ".json", urls), "utf8")),
    true,
  );
}
const sectionDirectory = new URL(
  "../content/localization/sections/",
  import.meta.url,
);
const englishSections = parseCatalog(
  readFileSync(new URL("en.json", sectionDirectory), "utf8"),
);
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
  coverage.set(tag, sectionCount(sections));
}
for (const tag of publishedLanguages)
  assert.equal(
    coverage.get(tag),
    sectionCount(englishSections),
    "Every released UI language has the full section dictionaries",
  );
for (const tag of tags) {
  assert.equal(direction(tag), languageRegistry[tag]?.direction);
  assert.equal(Intl.NumberFormat.supportedLocalesOf([tag]).length, 1);
  assert.equal(Intl.DateTimeFormat.supportedLocalesOf([tag]).length, 1);
}
const usages = new URL("../apps/web/src/", import.meta.url);
const source =
  [
    "pages/",
    "navigation/",
    "learning/",
    "assessment/",
    "progress/",
    "knowledge/",
    "laboratory/",
    "education/",
  ]
    .flatMap((folder) => {
      const root = new URL(folder, usages);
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
  `Section localization: ${sectionCount(englishSections)} keys in ${Object.keys(englishSections).length} sections; ${[...coverage].map(([tag, count]) => `${tag}=${count}`).join(", ")}; other sections use English fallback.`,
);
