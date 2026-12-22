import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { relative, resolve } from "node:path";

const project = fileURLToPath(new URL("../", import.meta.url));
const localization = "content/localization/";
const read = (path) => JSON.parse(readFileSync(resolve(project, path), "utf8"));
const baseline = process.argv[2];
function prior(path) {
  if (!baseline) return undefined;
  return JSON.parse(
    execFileSync("git", ["show", `${baseline}:${path}`], {
      cwd: project,
      encoding: "utf8",
    }),
  );
}
function flatten(value, prefix = "") {
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, child]) =>
      typeof child === "string"
        ? [[prefix + key, child]]
        : Object.entries(flatten(child, prefix + key + ".")),
    ),
  );
}

const locales = read(localization + "locales.json");
const glossary = read(localization + "terminology.json");
const governed = new Set(glossary.terms.flatMap((term) => term.messageKeys));
const canonical = read(localization + "messages/en.json");
const englishSections = flatten(read(localization + "sections/en.json"));
const originalEnglish = prior(localization + "messages/en.json") ?? canonical;
const commonLevels = new Set(["brand", "fields.level"]);
const englishIdentical = (copy, source, priorSource = source) =>
  Object.keys(source).filter(
    (key) => copy[key] === source[key] || copy[key] === priorSource[key],
  );
const languageRows = Object.entries(locales).map(([locale, metadata]) => {
  const path = localization + `messages/${locale}.json`;
  const local = read(path);
  const sectionPath = localization + `sections/${locale}.json`;
  const sections = existsSync(resolve(project, sectionPath))
    ? flatten(read(sectionPath))
    : {};
  const script = new Intl.Locale(locale).maximize().script;
  const nonLatin = script !== "Latn";
  const mixedCandidates = nonLatin
    ? Object.entries(local)
        .filter(
          ([key, copy]) =>
            copy !== canonical[key] &&
            copy !== originalEnglish[key] &&
            /[A-Za-z]{3,}/u.test(copy.replace(/\{[^}]+\}/gu, "")),
        )
        .map(([key]) => key)
    : [];
  const previous = prior(path);
  const actualKeys = Object.keys(local);
  assert.equal(actualKeys.length, Object.keys(canonical).length);
  return {
    locale,
    status: metadata.status,
    baseKeys: actualKeys.length,
    sectionKeys: Object.keys(sections).length,
    missingSectionKeys: Object.keys(englishSections).filter(
      (key) => !Object.hasOwn(sections, key),
    ).length,
    englishIdenticalBaseKeys:
      locale === "en"
        ? 0
        : englishIdentical(local, canonical, originalEnglish).length,
    englishIdenticalSectionKeys:
      locale === "en"
        ? 0
        : englishIdentical(sections, englishSections).filter(
            (key) => !commonLevels.has(key),
          ).length,
    glossaryKeys: governed.size,
    changedBaseKeys: previous
      ? actualKeys.filter((key) => local[key] !== previous[key]).length
      : null,
    neutralCountPatterns:
      local.courseTotal === local.courseTotalOne &&
      local.resultTotal === local.resultTotalOne,
    pluralCategories: new Intl.PluralRules(locale).resolvedOptions()
      .pluralCategories,
    possibleMixedScriptKeys: mixedCandidates,
  };
});

// Literal UI attribute candidates and visible text fragments are an inventory;
// identifiers, examples, code, and accepted loanwords need contextual review.
const candidates = [];
const files = ["apps/web/src", "packages/design-system/src"].flatMap((folder) =>
  readdirSync(resolve(project, folder), {
    recursive: true,
    withFileTypes: true,
  })
    .filter((entry) => entry.isFile() && /\.(astro|tsx)$/u.test(entry.name))
    .map((entry) => resolve(entry.parentPath, entry.name)),
);
for (const path of files) {
  const source = readFileSync(path, "utf8");
  for (const [index, line] of source.split(/\r?\n/u).entries()) {
    for (const match of line.matchAll(
      /\b(aria-label|placeholder|title)="([^"{}]+)"|>\s*([^<>{}\n]*\p{L}[^<>{}\n]*)\s*</gu,
    )) {
      const copy = (match[2] ?? match[3]).trim();
      if (copy.length < 3) continue;
      candidates.push({
        file: relative(project, path).replaceAll("\\", "/"),
        line: index + 1,
        kind: match[1] ?? "text",
        copy,
      });
    }
  }
}
console.log(
  JSON.stringify(
    {
      sourceFiles: files.length,
      commonKeys: Object.keys(canonical).length,
      sectionKeys: Object.keys(englishSections).length,
      glossaryKeys: governed.size,
      locales: languageRows,
      literalCandidates: candidates,
    },
    null,
    2,
  ),
);
