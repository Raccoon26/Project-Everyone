import { writeFile, rm, link } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { canonical } from "../packages/content-schema/src/canonical.ts";
import {
  registryDiff,
  verifyRegistration,
} from "../packages/content-schema/src/change.ts";
import { projectNavigation } from "../packages/content-schema/src/navigation.ts";
import { publication } from "../packages/content-schema/src/publication.ts";
import {
  activateRelease,
  activeSnapshot,
  checkedDirectory,
  stageRelease,
  verifySnapshot,
} from "../packages/content-schema/src/snapshot.ts";
import { validateQuestionRegistration } from "./question-registration.ts";
import { checkMediaFile } from "./media-files.ts";
import { ContentError } from "../packages/content-schema/src/validation.ts";
import {
  addBatch,
  migrate,
  readJson,
  readRegistry,
  readWorkspace,
} from "./content-input.ts";

const [command, ...args] = process.argv.slice(2);
const { values } = parseArgs({
  args,
  options: {
    registry: { type: "string" },
    against: { type: "string" },
    batch: { type: "string" },
    input: { type: "string" },
    write: { type: "string" },
    store: { type: "string" },
    media: { type: "string" },
    release: { type: "string" },
    "as-of": { type: "string" },
    snapshot: { type: "string" },
    members: { type: "string" },
    test: { type: "boolean" },
    activate: { type: "boolean" },
  },
});
const mode = values.test ? "test" : "public";
const store = values.store ?? ".content-store";

async function newFile(path: string, data: unknown) {
  const target = resolve(path);
  const base = await checkedDirectory(dirname(target));
  const temporary = join(base, ".content-" + randomUUID());
  try {
    await writeFile(temporary, canonical(data) + "\n", {
      flag: "wx",
      flush: true,
    });
    // Linking is atomic and fails without replacing an existing destination.
    await link(temporary, target);
  } finally {
    await rm(temporary, { force: true });
  }
}
function required(value: string | undefined, flag: string) {
  if (!value) throw new Error("Missing --" + flag);
  return value;
}
function print(data: unknown) {
  console.log(JSON.stringify(data, null, 2));
}

async function run() {
  if (command === "migrate") {
    const converted = values.input
      ? await migrate(await readJson(values.input))
      : await readWorkspace();
    if (values.write) await newFile(values.write, converted.registry);
    print({
      schemaVersion: converted.registry.schemaVersion,
      records: converted.registry.records.length,
      retainedV1ArchiveRecords: converted.legacyArchive?.records.length ?? 0,
      output: values.write ?? "dry-run",
      sourceModified: false,
    });
    return;
  }
  if (command === "verify-snapshot") {
    const verified = await verifySnapshot(
      required(values.snapshot, "snapshot"),
    );
    print({ ...verified.manifest, records: verified.contents.size });
    return;
  }
  if (command === "active") {
    print(await activeSnapshot(store, mode));
    return;
  }
  const base = await readRegistry(values.registry);
  const registry = values.batch ? await addBatch(base, values.batch) : base;
  const prior = values.against ? await readRegistry(values.against) : base;
  if (command === "validate" || command === "register") {
    const diff = verifyRegistration(prior, registry);
    const navigation = projectNavigation(registry, values.test);
    const questions = await validateQuestionRegistration(registry);
    if (values.media) {
      for (const item of registry.records.filter(
        (entry) => entry.data.file !== undefined,
      ))
        await checkMediaFile(values.media, item);
    }
    if (command === "register" && values.write)
      await newFile(values.write, registry);
    print({
      records: registry.records.length,
      locales: registry.locales.length,
      disciplines: navigation.catalog.subjects.length,
      courses: navigation.catalog.courses.length,
      changes: diff,
      questions,
      output: command === "register" ? (values.write ?? "dry-run") : undefined,
    });
    return;
  }
  if (command === "diff") {
    required(values.against, "against");
    print(registryDiff(prior, registry));
    return;
  }
  if (command === "rollback" || command === "build" || command === "inspect") {
    const id = required(values.release, "release");
    if (command === "rollback") {
      print(await activateRelease(store, id, registry, mode));
      return;
    }
    const request = {
      id,
      asOf: required(values["as-of"], "as-of"),
      channel: mode,
      members: values.members ? await readJson(values.members) : undefined,
    };
    if (command === "inspect") {
      const selection = publication(registry, request);
      print({
        release: selection.release,
        selected: selection.records.map(({ id, revision, kind }) => ({
          id,
          revision,
          kind,
        })),
      });
      return;
    }
    const snapshot = await stageRelease(store, registry, request, {
      readMedia: values.media
        ? async (record) => (await checkMediaFile(values.media!, record)).bytes
        : undefined,
    });
    if (values.activate) await activateRelease(store, id, registry, mode);
    print({
      path: snapshot.path,
      release: snapshot.manifest.releaseId,
      shards: snapshot.manifest.files.length,
      bytes: snapshot.manifest.files.reduce(
        (total, file) => total + file.bytes,
        0,
      ),
      active: Boolean(values.activate),
    });
    return;
  }
  throw new Error("Unknown content command: " + command);
}

await run().catch((error: unknown) => {
  console.error(
    error instanceof ContentError
      ? JSON.stringify(error.issues, null, 2)
      : error,
  );
  process.exitCode = 1;
});
