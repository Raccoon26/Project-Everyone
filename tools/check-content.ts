import { readFileSync } from "node:fs";
import { validateFoundationRegistry } from "../packages/content-schema/src/index.ts";

const data: unknown = JSON.parse(
  readFileSync(
    new URL("../content/foundation/registry.json", import.meta.url),
    "utf8",
  ),
);
const registry = validateFoundationRegistry(data);
console.log(
  `Foundation fixture: ${registry.disciplines.length} disciplines, ${registry.locales.length} locales, ${registry.records.length} synthetic records`,
);
