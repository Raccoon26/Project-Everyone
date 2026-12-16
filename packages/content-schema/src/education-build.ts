import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  curriculumDetails,
  examDetails,
  levelAlignment,
} from "./curriculum.ts";
import {
  editionAddress,
  editionKey,
  territory,
  type Edition,
  type EducationIndex,
  type EducationList,
  type EducationLocator,
  type Labelled,
} from "./education-view.ts";
import type { PublicRecord } from "./publication.ts";
import { inspectActiveSnapshot, type SnapshotManifest } from "./snapshot.ts";

export async function openEducationRelease(
  store: string,
  authorize: (manifest: SnapshotManifest) => boolean,
) {
  const projected: PublicRecord[] = [];
  const snapshot = await inspectActiveSnapshot(
    store,
    "public",
    (_shard, records) => {
      projected.push(...records);
    },
  );
  if (!snapshot || !authorize(snapshot.manifest))
    throw new Error("Education requires an authorized public snapshot");
  return { manifest: snapshot.manifest, editions: projectEducation(projected) };
}

export function projectEducation(records: PublicRecord[]): Edition[] {
  const exact = new Map(records.map((row) => [editionKey(row), row]));
  const label = ({ id, revision, title, locale }: Labelled): Labelled => ({
    id,
    revision,
    title,
    locale,
  });
  const relation = (row: PublicRecord, role: string) =>
    row.links.flatMap((link) => {
      if (link.role !== role) return [];
      const target = exact.get(editionKey(link.target));
      return target ? [target] : [];
    });
  const translations = new Map<string, Labelled[]>();
  const related = new Map<string, Labelled[]>();
  const versions = new Map<string, PublicRecord[]>();
  for (const row of records) {
    if (row.kind === "curriculum" || row.kind === "exam") {
      const group = versions.get(row.id) ?? [];
      group.push(row);
      versions.set(row.id, group);
    }
    if (row.kind === "translation")
      for (const original of relation(row, "original")) {
        const key = editionKey(original);
        const choices = translations.get(key) ?? [];
        choices.push({
          ...label(row),
          title: String(row.data.translatedTitle),
        });
        translations.set(key, choices);
      }
    if (row.kind === "curriculum")
      for (const older of relation(row, "replaces")) {
        const after = related.get(editionKey(older)) ?? [];
        after.push(label(row));
        related.set(editionKey(older), after);
      }
  }
  return records.flatMap((row): Edition[] => {
    if (
      (row.kind !== "curriculum" && row.kind !== "exam") ||
      !row.data.education
    )
      return [];
    const curriculum =
      row.kind === "curriculum"
        ? curriculumDetails.parse(row.data.education)
        : undefined;
    const exam =
      row.kind === "exam"
        ? {
            ...examDetails.parse(row.data.education),
            duration: Number(row.data.durationMinutes),
            questions: new Set(
              relation(row, "assessment").flatMap((assessment) =>
                relation(assessment, "question").map(editionKey),
              ),
            ).size,
          }
        : undefined;
    const mappings = relation(row, "mapping")
      .map((mapping) => ({
        stage: String(mapping.data.levelCode),
        order: Number(mapping.data.order),
        alignment: mapping.data.alignment
          ? levelAlignment.parse(mapping.data.alignment)
          : undefined,
        objectives: relation(mapping, "objective").map(label),
        sequence: relation(mapping, "sequence").flatMap((item) =>
          item.kind === "unit" || item.kind === "concept"
            ? [
                {
                  ...label(item),
                  kind: item.kind,
                  prerequisites: relation(item, "prerequisite").map(label),
                },
              ]
            : [],
        ),
      }))
      .sort((a, b) => a.order - b.order);
    return [
      {
        ...label(row),
        kind: row.kind,
        scope: row.scope,
        authority: exam?.authority ?? String(row.data.authority),
        year: exam?.year ?? Number(row.data.year),
        disciplines: [
          ...new Set([
            ...row.disciplines,
            ...relation(row, "mapping").flatMap(
              ({ disciplines }) => disciplines,
            ),
            ...relation(row, "assessment").flatMap((assessment) =>
              relation(assessment, "question").flatMap(
                ({ disciplines }) => disciplines,
              ),
            ),
          ]),
        ],
        curriculum,
        exam,
        mappings,
        sources: row.sources,
        curricula: relation(row, "curriculum").map(label),
        examConcepts: exam
          ? relation(row, "concept").map((concept) => ({
              ...label(concept),
              level:
                typeof concept.data.level === "number"
                  ? concept.data.level
                  : undefined,
            }))
          : undefined,
        translations: translations.get(editionKey(row)) ?? [],
        policies:
          exam?.policy === "protected"
            ? []
            : row.links
                .filter(({ role }) => role === "policy")
                .map(({ target }) => target),
        relatedEditions: [
          ...relation(row, "replaces").map(label),
          ...(related.get(editionKey(row)) ?? []),
          ...(versions.get(row.id) ?? [])
            .filter(({ revision }) => Math.abs(row.revision - revision) === 1)
            .map(label),
        ],
      },
    ];
  });
}

const batchSize = 24;
export function educationPages(editions: Edition[]) {
  const groups = new Map<string, Edition[]>();
  for (const edition of editions) {
    const group = edition.kind + ":" + territory(edition.scope);
    const records = groups.get(group) ?? [];
    records.push(edition);
    groups.set(group, records);
  }
  return [...groups.values()].flatMap((group) => {
    group.sort(
      (a, b) =>
        b.year - a.year || editionKey(a).localeCompare(editionKey(b), "en"),
    );
    return Array.from(
      { length: Math.ceil(group.length / batchSize) },
      (_, page) => ({
        kind: group[0]!.kind,
        territory: territory(group[0]!.scope),
        page: page + 1,
        entries: group.slice(page * batchSize, (page + 1) * batchSize),
      }),
    );
  });
}

export async function writeEducation(
  root: string | undefined,
  editions: Edition[],
) {
  const index: EducationIndex = { curriculum: {}, exam: {} };
  const directory = root && join(root, "education-data");
  if (directory) await mkdir(directory, { recursive: true });
  let bytes = 0,
    files = 0,
    tags: string[] = [];
  async function emit(value: unknown): Promise<EducationLocator> {
    const contents = JSON.stringify(value);
    const sha256 = createHash("sha256").update(contents).digest("hex");
    const size = Buffer.byteLength(contents);
    if (size > 2 * 1024 * 1024)
      throw new Error("Split the oversized education edition");
    if (directory) await writeFile(join(directory, sha256 + ".json"), contents);
    bytes += size;
    files++;
    tags.push(sha256);
    return { sha256, bytes: size };
  }
  const packs = [];
  for (const group of educationPages(editions)) {
    tags = [];
    const list: EducationList = [];
    for (const edition of group.entries) {
      const { id, revision, title, locale } = edition;
      list.push({
        label: { id, revision, title, locale },
        detail: await emit(edition),
        year: edition.year,
        stage: edition.curriculum?.stage ?? edition.exam!.stage,
        subjects: [
          ...new Set(
            edition.exam?.sections.map(({ name }) => name) ??
              edition.mappings.flatMap(({ alignment }) =>
                alignment ? [alignment.subject] : [],
              ),
          ),
        ],
        levels: [
          ...new Set(
            edition.examConcepts?.flatMap(({ level }) =>
              level === undefined ? [] : [level],
            ) ??
              edition.mappings.flatMap(
                ({ alignment }) => alignment?.levels ?? [],
              ),
          ),
        ],
      });
    }
    (index[group.kind][group.territory] ??= []).push(await emit(list));
    packs.push({
      title: `${group.territory} · ${group.kind} · ${group.page}`,
      path: editionAddress(
        group.kind,
        group.territory,
        group.page,
        group.entries[0]!,
      ),
      tags,
      revisions: group.entries.map(editionKey),
    });
  }
  return { index, packs, bytes, files };
}
