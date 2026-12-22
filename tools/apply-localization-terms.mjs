import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";

const root = new URL("../content/localization/", import.meta.url);
const load = (file) => JSON.parse(readFileSync(new URL(file, root), "utf8"));
const glossary = load("terminology.json");
const locales = Object.keys(load("locales.json"));
const write = process.argv.includes("--write");

for (const locale of locales) {
  const file = `messages/${locale}.json`;
  const messages = load(file);
  let changed = 0;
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
  }
  if (write && changed)
    writeFileSync(
      new URL(file, root),
      JSON.stringify(messages, null, 2) + "\n",
    );
  if (!write) assert.equal(changed, 0, `${locale}: terminology drift`);
  console.log(`${locale}: ${changed} changed labels`);
}
