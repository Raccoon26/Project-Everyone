import { readFileSync, lstatSync, realpathSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  identity,
  recordSchema,
  type ContentRecord,
} from "../packages/content-schema/src/model.ts";

// Long prerequisite chains revisit many small lessons in a single validation.
// Bound both the number of parsed packets and their combined source size.
// Private to one lookup. This holds no validation decisions across invocations.
export function lessonCache() {
  const entries = new Map<
    string,
    { records: Map<string, ContentRecord>; bytes: number }
  >();
  let bytes = 0;
  return {
    get: (slug: string) => entries.get(slug)?.records,
    put(slug: string, records: Map<string, ContentRecord>, size: number) {
      if (
        entries.has(slug) ||
        !Number.isSafeInteger(size) ||
        size <= 0 ||
        size > 262144
      )
        throw new Error("Invalid lesson cache entry");
      while (entries.size >= 256 || bytes + size > 4 * 1024 * 1024) {
        const oldest = entries.keys().next().value!;
        bytes -= entries.get(oldest)!.bytes;
        entries.delete(oldest);
      }
      entries.set(slug, { records, bytes: size });
      bytes += size;
    },
  };
}

// Add one exact private, authored lesson closure at a time. No writes to the source catalogue.
export function foundationLookup(db: DatabaseSync) {
  const byRevision = db.prepare(
    "SELECT body FROM records WHERE id=? AND revision=?",
  );
  const byId = db.prepare(
    "SELECT body FROM records WHERE id=? ORDER BY revision DESC LIMIT 1",
  );
  const cache = lessonCache();
  const index =
    JSON.parse(readFileSync("docs/content/math-focus.json", "utf8"))
      .privateUnits ?? {};
  function fetch(id: string, revision?: number) {
    const found =
      revision === undefined ? byId.get(id) : byRevision.get(id, revision);
    if (!id.includes(":foundation-")) return found;
    const match = /^[a-z][a-z0-9-]*:foundation-([a-z0-9-]+)$/u.exec(id);
    if (!match) return found;
    const slug = match[1]!;
    const folder = resolve(".content-store", "tri-language", "authoring");
    const path = resolve(folder, "foundation-" + slug + ".json");
    if (!Object.hasOwn(index, "unit:foundation-" + slug + "@1")) return found;
    if (!existsSync(path)) throw new Error("Restore the pinned private lesson");
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(slug))
      throw new Error("Unexpected lesson path");
    if (realpathSync(folder) !== folder)
      throw new Error("Use the project-local authoring directory");
    if (found || byId.get(id))
      throw new Error("Local lesson cannot shadow a registered ID");
    if (!cache.get(slug)) {
      const info = lstatSync(path);
      if (
        realpathSync(path) !== path ||
        info.nlink !== 1 ||
        !info.isFile() ||
        info.size > 262144
      )
        throw new Error("Invalid lesson snapshot");
      const raw = readFileSync(path);

      if (
        index?.["unit:foundation-" + slug + "@1"] !==
        createHash("sha256").update(raw).digest("hex")
      )
        throw new Error("Unpinned private lesson");
      const map = readFoundation(raw, slug, (id) => Boolean(byId.get(id)));
      cache.put(slug, map, raw.byteLength);
    }
    const record = cache.get(slug)?.get(id);
    if (!record || (revision !== undefined && record.revision !== revision))
      return undefined;
    return { body: JSON.stringify(record) };
  }
  return {
    get: fetch,
    lesson: (id: string) => {
      if (!id.startsWith("unit:foundation-")) return [];
      const result = fetch(id, 1);
      const closure = cache.get(id.slice("unit:foundation-".length));
      if (!result || !closure) throw new Error("No private unit header");
      const rows = [...closure.values()];
      if (rows.some((row) => identity(row) !== row.id + "@1"))
        throw new Error("Non-initial edition");
      return rows;
    },
  };
}

export function readFoundation(
  raw: Buffer,
  slug: string,
  registered: (id: string) => boolean,
) {
  const data = JSON.parse(raw.toString("utf8")) as {
    records: ContentRecord[];
  };
  const map = new Map<string, ContentRecord>();
  const allowed = new Set([
    "course",
    "unit",
    "concept",
    "learningObjective",
    "explanation",
    "example",
    "answerExplanation",
  ]);
  if (
    !Array.isArray(data.records) ||
    !data.records.length ||
    data.records.length > 48
  )
    throw new Error("Bound the private source packet");
  for (const rawRecord of data.records) {
    const r = recordSchema.parse(rawRecord);
    if (
      !allowed.has(r.kind) ||
      r.id.split(":")[0] !==
        r.kind.replace(/[A-Z]/gu, (x) => "-" + x.toLowerCase()) ||
      !r.id.endsWith(":foundation-" + slug) ||
      r.revision !== 1 ||
      r.previous ||
      r.state !== "DRAFT" ||
      r.locale !== "ko" ||
      r.author !== "tri-language-author" ||
      r.risk !== "standard" ||
      r.purpose !== "learning" ||
      r.origin !== "authored" ||
      r.disciplines.length !== 1 ||
      r.disciplines[0] !== "discipline:01" ||
      r.scope.kind !== "international" ||
      registered(r.id) ||
      map.has(r.id)
    )
      throw new Error("Invalid, duplicate or overlapping discovery lesson");
    map.set(r.id, r);
  }
  if (
    !map.has("unit:foundation-" + slug) ||
    !map.has("course:foundation-" + slug)
  )
    throw new Error("Expected an exact course and unit pair");

  const course = map.get("course:foundation-" + slug)!;
  const unit = map.get("unit:foundation-" + slug)!;
  const linked = new Set([course.id]);
  const queue = [course];
  for (let i = 0; i < queue.length; i++)
    for (const link of queue[i]!.links) {
      if (link.target.id.endsWith(":foundation-" + slug)) {
        const target = map.get(link.target.id);
        if (!target || target.revision !== link.target.revision)
          throw new Error("Unresolved material reference");
        if (!linked.has(target.id)) {
          linked.add(target.id);
          queue.push(target);
        }
      }
    }
  if (
    linked.size !== map.size ||
    course.data.level !== unit.data.level ||
    !course.links.some((l) => l.role === "units" && l.target.id === unit.id) ||
    !unit.links.some((l) => l.role === "prerequisite")
  )
    throw new Error(
      "Connect every teaching record to its level and exact prerequisite",
    );

  return map;
}
