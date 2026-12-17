import { relative, resolve, isAbsolute } from "node:path";
import { lstat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { editorialWorkspace } from "../infrastructure/editorial/workspace.ts";
import { change } from "../packages/content-schema/src/editorial.ts";
import { sha256 } from "../packages/content-schema/src/canonical.ts";
import { ContentError } from "../packages/content-schema/src/validation.ts";
import {
  checkedDirectory,
  checkedFile,
} from "../packages/content-schema/src/snapshot.ts";
import { readWorkspace } from "./content-input.ts";

const project = fileURLToPath(new URL("..", import.meta.url));
const { values } = parseArgs({
  options: {
    batch: { type: "string" },
    author: { type: "string" },
    reason: { type: "string" },
    commit: { type: "boolean" },
  },
});
if (
  !values.batch ||
  !values.author ||
  !/^[a-z][a-z0-9-]{2,63}$/u.test(values.author) ||
  !values.reason
)
  throw new Error(
    "Pass --batch, --author and --reason. Add --commit to save a validated draft batch.",
  );
const batch = resolve(values.batch);
const inside = relative(project, batch);
if (!inside || isAbsolute(inside) || /^\.\.(?:[/\\]|$)/u.test(inside))
  throw new Error("Keep authoring batches within this project");
if ((await lstat(batch)).size > 4 * 1024 * 1024)
  throw new Error("Split the file into batches under 4 MiB");
const buffer = await checkedFile(batch);
const input: unknown = JSON.parse(buffer.toString("utf8"));
if (!input || typeof input !== "object")
  throw new Error("Provide a JSON record array or batch object");
const command = change.parse({
  ...(Array.isArray(input) ? { records: input } : input),
  action: "batch",
  reason: values.reason,
  dryRun: !values.commit,
});
const store = await checkedDirectory(resolve(project, ".content-store"), true);
const root = resolve(store, "dev20-authoring");
const workspace = await editorialWorkspace(
  root,
  (await readWorkspace()).registry,
  { channel: "public", authority: () => false },
);
try {
  const request = sha256(JSON.stringify(command));
  const result = await workspace.perform(
    { role: "writer", actor: values.author },
    request,
    command,
    Date.now(),
  );
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  if (!(error instanceof ContentError)) throw error;
  console.error(JSON.stringify(error.issues, null, 2));
  process.exitCode = 1;
} finally {
  workspace.close();
}
