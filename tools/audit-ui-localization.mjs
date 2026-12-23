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
const sourceFiles = ["apps/web/src", "packages/design-system/src"].flatMap(
  (folder) =>
    readdirSync(resolve(project, folder), {
      recursive: true,
      withFileTypes: true,
    })
      .filter(
        (entry) =>
          entry.isFile() && /\.(astro|tsx|ts|mjs|js)$/u.test(entry.name),
      )
      .map((entry) => resolve(entry.parentPath, entry.name)),
);
const files = sourceFiles.filter((path) => /\.(astro|tsx)$/u.test(path));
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
// This catches additional direct DOM assignments and accessibility attributes.
// Indirect values, interpolated strings and complete runtime paths still need
// inspection in their actual UI context.
const scriptLiteralCandidates = [];
for (const path of sourceFiles) {
  const source = readFileSync(path, "utf8");
  for (const match of source.matchAll(
    /\.(textContent|innerText|placeholder|title|ariaLabel)\s*=\s*(["'])([^"'\n]+)\2|\.setAttribute\(\s*["'](aria-label|title|placeholder)["']\s*,\s*(["'])([^"'\n]+)\5|\.createTextNode\(\s*(["'])([^"'\n]+)\7/gu,
  )) {
    const copy = (match[3] ?? match[6] ?? match[8]).trim();
    if (!/\p{L}/u.test(copy)) continue;
    scriptLiteralCandidates.push({
      file: relative(project, path).replaceAll("\\", "/"),
      line: source.slice(0, match.index).split(/\r?\n/u).length,
      kind: match[1] ?? match[4] ?? "createTextNode",
      copy,
    });
  }
}
console.log(
  JSON.stringify(
    {
      sourceFiles: files.length,
      scriptScanFiles: sourceFiles.length,
      commonKeys: Object.keys(canonical).length,
      sectionKeys: Object.keys(englishSections).length,
      glossaryKeys: governed.size,
      locales: languageRows,
      literalCandidates: candidates,
      scriptLiteralCandidates,
    },
    null,
    2,
  ),
);
