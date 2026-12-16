import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { identity } from "../packages/content-schema/src/model.ts";
import { sha256 } from "../packages/content-schema/src/canonical.ts";
import type { PublicRecord } from "../packages/content-schema/src/publication.ts";
import {
  conceptUrl,
  lessonUrl,
  linked,
} from "../packages/learning-engine/src/catalog.ts";
import type {
  PrintCatalog,
  PrintUnit,
} from "../packages/planning-engine/src/printing.ts";
import type { Locator } from "../packages/assessment-engine/src/contracts.ts";

export async function buildPrintCatalog(
  root: string,
  release: string,
  records: PublicRecord[],
) {
  const exact = new Map(records.map((row) => [identity(row), row]));
  const curricula = new Map<string, PrintUnit["curricula"]>();
  for (const row of records.filter(({ kind }) => kind === "curriculum")) {
    for (const mapping of linked(row, "mapping")) {
      for (const key of linked(exact.get(identity(mapping))!, "sequence")) {
        const id = identity(key);
        const group = curricula.get(id) ?? [];
        group.push({ id: row.id, revision: row.revision });
        curricula.set(id, group);
      }
    }
  }
  const groups = new Map<string, PrintUnit[]>();
  const used = new Set<string>();
  async function add(
    unit: PublicRecord,
    course: PublicRecord,
    path: string,
    kind: PrintUnit["kind"],
  ) {
    if (used.has(path)) return;
    used.add(path);
    const file = join(root, path, "index.html");
    if (
      !(await access(file).then(
        () => true,
        () => false,
      ))
    )
      return;
    const bytes = await readFile(file);
    if (
      !bytes.includes(Buffer.from("data-reader-content=")) ||
      bytes.byteLength > 2 * 1024 * 1024
    )
      return;
    const { id, revision, title, locale, scope } = unit;
    const disciplines = unit.disciplines.length
      ? unit.disciplines
      : course.disciplines;
    const courses = [
      ...(curricula.get(identity(unit)) ?? []),
      ...linked(unit, "curriculum"),
      ...linked(course, "curriculum"),
    ];
    const item: PrintUnit = {
      key: { id, revision },
      course: { id: course.id, revision: course.revision },
      title,
      courseTitle: course.title,
      locale,
      kind,
      discipline: disciplines,
      curricula: [
        ...new Map(courses.map((row) => [identity(row), row])).values(),
      ],
      territory:
        scope.kind === "country"
          ? scope.country
          : scope.kind === "subdivision"
            ? scope.subdivision
            : undefined,
      level:
        typeof unit.data.level === "number"
          ? unit.data.level
          : typeof course.data.level === "number"
            ? course.data.level
            : undefined,
      file: { path, sha256: sha256(bytes), bytes: bytes.byteLength },
    };
    for (const discipline of ["all", ...disciplines]) {
      const group = groups.get(discipline) ?? [];
      group.push(item);
      groups.set(discipline, group);
    }
  }
  const revisions = new Map<string, PublicRecord[]>();
  for (const row of records.filter(({ kind }) => kind === "unit")) {
    const entries = revisions.get(row.id) ?? [];
    entries.push(row);
    revisions.set(row.id, entries);
  }
  const courses = records
    .filter(({ kind }) => kind === "course")
    .sort((a, b) => b.revision - a.revision);
  for (const course of courses)
    for (const key of linked(course, "units")) {
      for (const unit of revisions.get(key.id) ?? [])
        await add(unit, course, "/en" + lessonUrl(course, unit, true), "unit");
    }
  for (const concept of records.filter(({ kind }) => kind === "concept"))
    await add(concept, concept, "/en" + conceptUrl(concept, true), "concept");
  await mkdir(join(root, "print-data"), { recursive: true });
  const disciplines = [
    ...new Map(
      records
        .filter((row) => row.kind === "discipline")
        .map((row) => [row.id, { id: row.id, title: row.title }]),
    ).values(),
  ];
  const catalog: PrintCatalog = {
    version: 1,
    release,
    chapters: {},
    disciplines,
  };
  let index = 0;
  for (const [group, items] of groups) {
    const files: Locator[] = [];
    for (let i = 0; i < items.length; i += 40) {
      const data = Buffer.from(JSON.stringify(items.slice(i, i + 40)));
      const path = `/print-data/${++index}.json`;
      await writeFile(join(root, path), data);
      files.push({ path, sha256: sha256(data), bytes: data.byteLength });
    }
    catalog.chapters[group] = files;
  }
  await writeFile(
    join(root, "print-data/catalog.json"),
    JSON.stringify(catalog),
  );
}
