import { identity, type ContentKey } from "../../content-schema/src/model.ts";
import type { PublicRecord } from "../../content-schema/src/publication.ts";
import {
  inspectActiveSnapshot,
  readSnapshotShard,
  type SnapshotManifest,
  type SnapshotShard,
} from "../../content-schema/src/snapshot.ts";
import type { TranslationSignal } from "../../localization/src/content.ts";

type Entry = Pick<
  PublicRecord,
  "id" | "revision" | "kind" | "title" | "locale" | "scope"
> & {
  path: SnapshotShard;
  parent?: ContentKey;
  subject?: ContentKey;
  topic?: ContentKey;
  units: ContentKey[];
  original?: ContentKey;
};
export type RouteEntry = Omit<Entry, "path">;
export type Replacement = { from: ContentKey; to: ContentKey };
type Policy =
  | { channel: "test" }
  | { channel: "public"; authorize: (manifest: SnapshotManifest) => boolean };
type Options = {
  translations?: TranslationSignal[];
  replacements?: Replacement[];
};

export const textbookUrl = (course: ContentKey) =>
  "/courses/" + suffix(course) + "/textbook/";
export const lessonUrl = (
  course: ContentKey,
  unit: ContentKey,
  historical = false,
) =>
  "/courses/" +
  suffix(course) +
  "/units/" +
  suffix(unit) +
  "/" +
  (historical ? "revisions/" + unit.revision + "/" : "");
export const conceptUrl = (concept: ContentKey, historical = false) =>
  "/concepts/" +
  suffix(concept) +
  "/" +
  (historical ? "revisions/" + concept.revision + "/" : "");
export const suffix = (content: ContentKey) => content.id.split(":")[1]!;
export const linked = (item: PublicRecord, role: string) =>
  item.links.filter((link) => link.role === role).map(({ target }) => target);

export async function openLearningCatalog(
  store: string,
  policy: Policy,
  options: Options = {},
) {
  const index = new Map<string, Entry>();
  const histories = new Map<string, Entry[]>();
  const translations = new Map<string, Entry[]>();
  const snapshot = await inspectActiveSnapshot(
    store,
    policy.channel,
    (file, records) => {
      for (const record of records) {
        const entry: Entry = {
          id: record.id,
          revision: record.revision,
          kind: record.kind,
          title: record.title,
          locale: record.locale,
          scope: record.scope,
          path: file,
          parent: linked(record, "parent")[0],
          subject:
            linked(record, "subject")[0] ??
            (record.kind === "course" && record.disciplines[0]
              ? { id: record.disciplines[0], revision: 1 }
              : undefined),
          topic: linked(record, "topic")[0],
          units: linked(record, "units"),
          original: linked(record, "original")[0],
        };
        index.set(identity(entry), entry);
        const versions = histories.get(entry.id) ?? [];
        versions.push(entry);
        histories.set(entry.id, versions);
        if (entry.kind === "translation" && entry.original) {
          const group = translations.get(entry.original.id) ?? [];
          group.push(entry);
          translations.set(entry.original.id, group);
        }
      }
    },
  );

  if (
    !snapshot ||
    (policy.channel === "public" && !policy.authorize(snapshot.manifest))
  ) {
    throw new Error("No authorized learning release");
  }
  for (const list of histories.values())
    list.sort((a, b) => b.revision - a.revision);
  for (const list of translations.values())
    list.sort((a, b) => b.revision - a.revision);
  const latest = [...histories.values()].flatMap((list) =>
    list[0] ? [list[0]] : [],
  );
  const courses = latest.filter(({ kind }) => kind === "course");
  const concepts = latest.filter(({ kind }) => kind === "concept");
  const classifications = latest.filter(
    ({ kind }) => kind === "discipline" || kind === "topic",
  );

  const info = (key: ContentKey) => index.get(identity(key));
  const revisions = (id: string) => histories.get(id) ?? [];
  const isWithdrawn = (key: ContentKey) =>
    snapshot.withdrawals.some(
      (item) =>
        item.id === key.id &&
        (item.revision === undefined || item.revision === key.revision),
    );
  const replacement = (key: ContentKey) =>
    options.replacements?.find(
      (item) => identity(item.from) === identity(key) && Boolean(info(item.to)),
    )?.to;

  function reading() {
    const loaded = new Map<string, Promise<Map<string, PublicRecord>>>();
    const directory = snapshot!.directory;
    async function record(key: ContentKey) {
      const entry = info(key);
      if (!entry) return undefined;
      let shard = loaded.get(entry.path.path);
      if (!shard) {
        shard = readSnapshotShard(directory, entry.path).then(
          (records) => new Map(records.map((item) => [identity(item), item])),
        );
        loaded.set(entry.path.path, shard);
      }
      const found = (await shard).get(identity(key));
      if (!found) throw new Error("Missing indexed learning record");
      return found;
    }
    async function variants(original: PublicRecord) {
      const candidates = translations.get(original.id) ?? [];
      const preferred = new Map<string, Entry>();
      for (const item of candidates) {
        const existing = preferred.get(item.locale);
        const exact = identity(item.original!) === identity(original);
        if (
          !existing ||
          (exact && identity(existing.original!) !== identity(original))
        )
          preferred.set(item.locale, item);
      }
      return (await Promise.all([...preferred.values()].map(record))).filter(
        (item): item is PublicRecord => item !== undefined,
      );
    }
    return { record, variants, shards: () => loaded.size };
  }

  return {
    manifest: snapshot.manifest,
    courses,
    concepts,
    classifications,
    info,
    revisions,
    isWithdrawn,
    replacement,
    reading,
    translations: options.translations ?? [],
  };
}
export type LearningCatalog = Awaited<ReturnType<typeof openLearningCatalog>>;
