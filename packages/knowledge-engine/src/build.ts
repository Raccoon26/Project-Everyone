import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ContentKey } from "../../content-schema/src/model.ts";
import { inspectActiveSnapshot } from "../../content-schema/src/snapshot.ts";
import { packGraph } from "./assets.ts";
import { graphRecord, projectGraph } from "./project.ts";

type Manifest = NonNullable<
  Awaited<ReturnType<typeof inspectActiveSnapshot>>
>["manifest"];
type Authority =
  | { channel: "test" }
  | { channel: "public"; authorize: (manifest: Manifest) => boolean };

export async function buildKnowledge(
  store: string,
  output: string,
  authority: Authority,
  replacements: readonly { from: ContentKey; to: ContentKey }[] = [],
) {
  const records: NonNullable<ReturnType<typeof graphRecord>>[] = [];
  const snapshot = await inspectActiveSnapshot(
    store,
    authority.channel,
    (_file, entries) => {
      for (const entry of entries) {
        const row = graphRecord(entry);
        if (row) records.push(row);
      }
    },
  );
  if (
    !snapshot ||
    (authority.channel === "public" && !authority.authorize(snapshot.manifest))
  )
    throw new Error("No authorized knowledge release");
  const graph = projectGraph(
    snapshot.manifest.releaseId,
    records,
    replacements,
  );
  await mkdir(output, { recursive: true });
  return packGraph(
    graph,
    authority.channel,
    (name, contents) => writeFile(join(output, name), contents),
    (contents) => createHash("sha256").update(contents).digest("hex"),
  );
}
