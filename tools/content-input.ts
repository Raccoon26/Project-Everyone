import { readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { upgradeNavigation } from "../packages/content-schema/src/navigation.ts";
import {
  registryHeader,
  type Registry,
} from "../packages/content-schema/src/model.ts";
import {
  ContentError,
  contentIssue,
  validateRegistry,
} from "../packages/content-schema/src/validation.ts";
import {
  checkedDirectory,
  checkedFile,
} from "../packages/content-schema/src/snapshot.ts";

export async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse((await checkedFile(file)).toString("utf8"));
  } catch (error) {
    const hint =
      error instanceof Error ? error.message : "Unable to load input";
    throw new ContentError([
      contentIssue("INPUT_FILE", "", hint, undefined, file),
    ]);
  }
}

export async function readWorkspace() {
  const at = (path: string) =>
    fileURLToPath(new URL("../" + path, import.meta.url));
  const [foundation, catalog, groups, native] = await Promise.all([
    readJson(at("content/foundation/registry.json")),
    readJson(at("content/navigation/catalog.json")),
    readJson(at("content/navigation/groups.json")),
    readJson(at("content/engine/registry.json")),
  ]);
  return upgradeNavigation(
    foundation,
    catalog as Parameters<typeof upgradeNavigation>[1],
    groups,
    native,
  );
}

export async function readRegistry(source?: string): Promise<Registry> {
  if (!source) return (await readWorkspace()).registry;
  const file = resolve(source);
  const data = await readJson(file);
  return validateRegistry(data, file);
}

export async function addBatch(previous: Registry, directory: string) {
  const folder = await checkedDirectory(directory);
  const files = (await readdir(folder)).sort();
  const records: unknown[] = [...previous.records];
  const origins = previous.records.map(() => "existing registry");
  for (const file of files) {
    if (!/^[a-z0-9][a-z0-9-]*\.json$/.test(file)) {
      throw new ContentError([
        contentIssue(
          "INPUT_PATH",
          "",
          "Use a named JSON batch file",
          undefined,
          join(folder, file),
        ),
      ]);
    }
    const source = join(folder, file);
    const items = await readJson(source);
    if (!Array.isArray(items))
      throw new ContentError([
        contentIssue(
          "BATCH_ARRAY",
          "",
          "Provide an array of records",
          undefined,
          source,
        ),
      ]);
    for (const item of items) {
      records.push(item);
      origins.push(source);
    }
  }
  return validateRegistry({ ...previous, records }, folder, undefined, origins);
}

export async function migrate(input: unknown) {
  // A complete v2 registry is validated again and returned unchanged on repeat.
  if (registryHeader.safeParse(input).success) {
    return { registry: validateRegistry(input), legacyArchive: undefined };
  }
  if (
    !input ||
    typeof input !== "object" ||
    !("schemaVersion" in input) ||
    input.schemaVersion !== 1
  ) {
    return { registry: validateRegistry(input), legacyArchive: undefined };
  }
  const { registry, legacyArchive } = upgradeNavigation(
    input,
    { subjects: [], topics: [], courses: [] },
    [],
    {
      schemaVersion: 2,
      records: [],
      locales: ["en"],
      countries: [],
      subdivisions: [],
    },
  );
  return { registry, legacyArchive };
}
