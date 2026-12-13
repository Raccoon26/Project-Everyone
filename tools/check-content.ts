import { readWorkspace, readJson } from "./content-input.ts";
import { projectNavigation } from "../packages/content-schema/src/navigation.ts";
import { publication } from "../packages/content-schema/src/publication.ts";
import { checkCountryLanguages } from "../packages/content-schema/src/access.ts";

const { registry, legacyArchive } = await readWorkspace();
const { catalog } = projectNavigation(registry);
const mapping = await readJson("content/foundation/country-languages.json");
checkCountryLanguages(mapping, registry.locales);

const candidate = publication(registry, {
  id: "repository-check",
  asOf: new Date().toISOString().slice(0, 10),
  channel: "public",
});
if (candidate.records.length)
  throw new Error(
    "Formal learning content requires an approved reviewer program",
  );
console.log(
  `Content: ${catalog.subjects.length} disciplines, ${catalog.topics.length} topics, ${catalog.courses.length} preparation listings; ${registry.locales.length} locale candidates, ${legacyArchive.records.length} quarantined v1 fixtures; ${candidate.records.length} formal learning records`,
);
