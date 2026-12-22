import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";

const root = new URL("../content/localization/", import.meta.url);
const load = (file) => JSON.parse(readFileSync(new URL(file, root), "utf8"));
const glossary = load("terminology.json");
const locales = Object.keys(load("locales.json"));
const write = process.argv.includes("--write");

for (const locale of locales) {
  const file = `messages/${locale}.json`;
  const sectionFile = `sections/${locale}.json`;
  const messages = load(file);
  const sections = load(sectionFile);
  let changed = 0;
  let sectionChanges = 0;
  for (const term of glossary.terms) {
    const preferred = term.preferred[locale];
    assert.equal(typeof preferred, "string", `${locale}: ${term.id}`);
    assert(preferred.trim(), `${locale}: ${term.id}`);
    for (const key of term.messageKeys) {
      assert(Object.hasOwn(messages, key), key);
      if (messages[key] !== preferred) {
        changed++;
        messages[key] = preferred;
      }
    }
    for (const key of term.sectionKeys ?? []) {
      const parts = key.split(".");
      const leaf = parts.pop();
      const parent = parts.reduce((record, part) => record?.[part], sections);
      assert(
        parent && Object.hasOwn(parent, leaf),
        `Missing section key ${locale}/${key}`,
      );
      if (parent[leaf] !== preferred) {
        sectionChanges++;
        parent[leaf] = preferred;
      }
    }
  }
  if (write && changed)
    writeFileSync(
      new URL(file, root),
      JSON.stringify(messages, null, 2) + "\n",
    );
  if (write && sectionChanges)
    writeFileSync(
      new URL(sectionFile, root),
      JSON.stringify(sections, null, 2) + "\n",
    );
  if (!write) assert.equal(changed, 0, `${locale}: terminology drift`);
  if (!write)
    assert.equal(sectionChanges, 0, `${locale}: section terminology drift`);
  console.log(
    `${locale}: ${changed} common and ${sectionChanges} section labels changed`,
  );
}
