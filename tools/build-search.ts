import { access, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import type { Fixed } from "../packages/assessment-engine/src/bank.ts";
import type { Rule } from "../packages/assessment-engine/src/contracts.ts";
import { materialAnchor } from "../packages/learning-engine/src/lesson.ts";
import { projectLabs } from "../packages/learning-engine/src/lab-catalog.ts";
import { labPath } from "../packages/learning-engine/src/lab.ts";
import {
  conceptUrl,
  lessonUrl,
  linked,
  suffix,
  textbookUrl,
  type Replacement,
} from "../packages/learning-engine/src/catalog.ts";
import {
  identity,
  type ContentKey,
} from "../packages/content-schema/src/model.ts";
import {
  inspectActiveSnapshot,
  type SnapshotManifest,
} from "../packages/content-schema/src/snapshot.ts";
import type { PublicRecord } from "../packages/content-schema/src/publication.ts";
import {
  openSearchBuild,
  publishSearch,
  searchAssets,
} from "../packages/content-schema/src/search/build.ts";
import {
  assetRoot,
  segmentLimit,
  type SearchInput,
  type SearchPointer,
} from "../packages/content-schema/src/search/model.ts";
import subjects from "../content/navigation/catalog.json" with { type: "json" };
import { subjectPath } from "../packages/content-schema/src/routes.ts";
import {
  educationPages,
  projectEducation,
} from "../packages/content-schema/src/education-build.ts";
import { editionAddress } from "../packages/content-schema/src/education-view.ts";

type Channel =
  | { channel: "test" }
  | { channel: "public"; authorize: (release: SnapshotManifest) => boolean };
export type PackSearch = (
  meta: { kind: string; path: string; language: string; course?: string },
  id: string,
) => Promise<{ path: string; files: string[] } | undefined>;
const short = (value: unknown, max: number) =>
  typeof value === "string"
    ? value.replace(/\s+/gu, " ").trim().slice(0, max)
    : "";
const list = (values: string[]) => [...new Set(values)];
const keys = (values: ContentKey[]) =>
  list(values.flatMap(({ id, revision }) => [id, id + "@" + revision]));
const keyOf = ({ id, revision }: ContentKey) => id + "@" + revision;
const region = (scope: PublicRecord["scope"]) =>
  scope.kind === "international"
    ? {}
    : {
        country: [scope.country],
        ...(scope.kind === "subdivision"
          ? { region: [scope.subdivision] }
          : {}),
      };
const fixedUrl = (
  key: ContentKey,
  language: string,
  translation?: ContentKey,
) =>
  "/practice/?item=" +
  encodeURIComponent(key.id) +
  "&revision=" +
  key.revision +
  "&language=" +
  encodeURIComponent(language) +
  (translation
    ? "&translation=" + encodeURIComponent(identity(translation))
    : "");

export async function writeSearchRelease(
  root: string,
  release: string,
  channel: SearchPointer["channel"],
  entries: SearchInput[],
  labels: Record<string, string>,
  publish = true,
  withdrawals: string[] = [],
) {
  const directory = join(root, "search-data");
  const builder = await openSearchBuild(
    directory,
    release,
    channel,
    labels,
    [],
    withdrawals,
  );
  const groups = new Map<string, SearchInput[]>();
  for (const row of entries) {
    const name = [
      row.locale,
      row.kind,
      row.filters.discipline?.[0] ?? "all",
    ].join(".");
    const group = groups.get(name);
    if (group) group.push(row);
    else groups.set(name, [row]);
  }
  for (const [group, rows] of groups) {
    for (let i = 0; i < rows.length; i += segmentLimit) {
      await builder.append(
        group + "." + String(Math.floor(i / segmentLimit)).padStart(6, "0"),
        rows.slice(i, i + segmentLimit),
      );
    }
  }
  const result = await builder.finish();
  if (publish) await publishSearch(directory, result.pointer, channel);
  return result;
}

export async function buildReviewSearch(options: {
  root: string;
  store: string;
  policy: Channel;
  replacements: Replacement[];
  fixed?: readonly Fixed[];
  rules?: readonly Rule[];
}): Promise<PackSearch> {
  const { root, store, policy, replacements, fixed } = options;
  const records: PublicRecord[] = [];
  const verified = await inspectActiveSnapshot(
    store,
    policy.channel,
    (_file, rows) => {
      records.push(...rows);
    },
  );
  if (
    !verified ||
    (policy.channel === "public" && !policy.authorize(verified.manifest))
  )
    throw new Error("Search requires an authorized snapshot");
  const { releaseId } = verified.manifest;
  const byKey = new Map(records.map((record) => [identity(record), record]));
  const labels = Object.fromEntries(
    records
      .filter((record) =>
        [
          "discipline",
          "topic",
          "course",
          "unit",
          "curriculum",
          "exam",
        ].includes(record.kind),
      )
      .map((record) => [record.id, record.title]),
  );
  for (const record of records.filter(
    (record) => record.kind === "curriculum" || record.kind === "exam",
  ))
    labels[keyOf(record)] = record.title + " · " + record.revision;
  const allowedCourses = records.filter((record) => record.kind === "course");
  const parents = new Map<string, PublicRecord[]>();
  for (const course of allowedCourses)
    for (const unit of linked(course, "units")) {
      const group = parents.get(identity(unit)) ?? [];
      group.push(course);
      parents.set(identity(unit), group);
    }
  const curriculums = new Map<string, ContentKey[]>();
  for (const curriculum of records.filter((row) => row.kind === "curriculum")) {
    for (const mapping of linked(curriculum, "mapping")) {
      const authoring = byKey.get(identity(mapping));
      if (!authoring) continue;
      for (const content of linked(authoring, "sequence")) {
        const id = identity(content);
        const group = curriculums.get(id) ?? [];
        group.push(curriculum);
        curriculums.set(id, group);
      }
    }
  }
  const all: SearchInput[] = [];
  const added = new Set<string>();
  const assets = new Map<string, Promise<boolean>>();
  const isPage = (url: string) => {
    const path = decodeURIComponent(url.split(/[?#]/u, 1)[0]!).replace(
      /^\//u,
      "",
    );
    if (!assets.has(path))
      assets.set(
        path,
        access(join(root, path, "index.html")).then(
          () => true,
          () => false,
        ),
      );
    return assets.get(path)!;
  };
  const lessonHosts = new Map<string, SearchInput>();
  const latest = new Map<string, number>();
  for (const row of records)
    latest.set(row.id, Math.max(latest.get(row.id) ?? 0, row.revision));
  const legacySubjects = new Map(
    subjects.subjects.map((row) => [row.id, row.slug]),
  );
  const legacyTopics = new Map(
    subjects.topics.map((row) => [row.id, row.slug]),
  );
  for (const record of records) {
    const { kind, id, revision, locale, title, scope, disciplines, data } =
      record;
    const code = short(data.intro ?? data.summary, 320);
    const meta: SearchInput["filters"] = {
      discipline: list(disciplines),
      ...region(scope),
      curriculum: keys(curriculums.get(identity(record)) ?? []),
      ...(typeof data.level === "number"
        ? { level: [String(data.level)] }
        : {}),
    };
    const fields = {
      id,
      revision,
      locale,
      title,
      status: "published" as const,
      description: code || undefined,
    };
    let entry: SearchInput | undefined;
    if (kind === "course" && latest.get(id) === revision) {
      const href = textbookUrl(record);
      if (await isPage(href))
        entry = {
          ...fields,
          kind: "textbook",
          href,
          filters: {
            ...meta,
            course: [id],
            topic: keys(linked(record, "topic")),
          },
        };
    } else if (kind === "unit") {
      const courses = parents.get(identity(record)) ?? [];
      const course = courses.find(
        (candidate) => latest.get(candidate.id) === candidate.revision,
      );
      if (course) {
        const href = lessonUrl(course, record, true);
        if (await isPage(href))
          entry = {
            ...fields,
            kind,
            href,
            filters: {
              ...meta,
              course: keys(courses),
              unit: [id],
              topic: keys(courses.flatMap((course) => linked(course, "topic"))),
            },
          };
      }
    } else if (kind === "concept") {
      const href = conceptUrl(record, true);
      if (await isPage(href)) entry = { ...fields, kind, href, filters: meta };
    } else if (kind === "discipline" || kind === "topic") {
      const subject =
        kind === "discipline" ? id : linked(record, "subject")[0]?.id;
      const navigation = subject
        ? subjectPath(
            legacySubjects.get(subject) ?? suffix({ id: subject, revision }),
            kind === "topic"
              ? (legacyTopics.get(id) ?? suffix(record))
              : undefined,
          )
        : "";
      const fallback =
        "/learn/catalog/" +
        kind +
        "/" +
        encodeURIComponent(suffix(record)) +
        "/" +
        revision +
        "/";
      const href =
        navigation && (await isPage(navigation)) ? navigation : fallback;
      if (await isPage(href))
        entry = {
          ...fields,
          kind,
          href,
          filters: {
            ...meta,
            discipline: subject ? list([subject, ...disciplines]) : disciplines,
          },
        };
    }
    if (!entry) continue;
    all.push(entry);
    added.add(identity(record));
    if (kind === "unit" || kind === "concept") {
      const children = linked(record, "material");
      const bodies: string[] = [];
      for (const child of children) {
        const material = byKey.get(identity(child));
        if (!material) continue;
        if (
          ["example", "explanation"].includes(material.kind) &&
          !lessonHosts.has(identity(material))
        )
          lessonHosts.set(identity(material), entry);
        if (
          [
            "explanation",
            "definition",
            "summary",
            "example",
            "proof",
            "derivation",
          ].includes(material.kind)
        )
          bodies.push(short(material.data.body, 720));
      }
      entry.body = bodies.join(" ").slice(0, 4096);
    }
  }
  for (const { row, config, lesson } of projectLabs(records)) {
    const href = labPath(row);
    if (!(await isPage(href))) continue;
    all.push({
      id: row.id,
      revision: row.revision,
      locale: row.locale,
      title: short(row.title, 240),
      kind: "experiment",
      status: "published",
      href,
      description: short(row.data.objective, 160),
      body: short(
        `${row.data.description} ${lesson.assumptions} ${lesson.alternative}`,
        2400,
      ),
      filters: {
        discipline: row.disciplines,
        unit: keys(linked(row, "unit")),
        course: keys(linked(row, "course")),
        curriculum: keys(linked(row, "curriculum")),
        type: [config.model],
        visualization:
          config.model === "orbit" ? ["2D", "3D", "text"] : ["2D", "text"],
        offline: ["available"],
        level: lesson.profiles.map(({ level }) => String(level)),
        ...region(row.scope),
      },
    });
  }
  for (const record of records.filter(
    (row) => row.kind === "example" || row.kind === "explanation",
  )) {
    const host = lessonHosts.get(identity(record));
    if (!host) continue;
    const answer = linked(record, "solution")
      .map((key) => byKey.get(identity(key)))
      .find((item) => item?.kind === "answerExplanation");
    const body = short(record.data.body, 2400);
    all.push({
      id: record.id,
      revision: record.revision,
      locale: record.locale,
      title: record.title,
      kind: record.kind === "example" ? "example" : "explanation",
      status: "published",
      description: short(body, 160),
      body: [body, short(answer?.data.body, 1200)].join(" "),
      href:
        host.href +
        (record.kind === "explanation" && typeof record.data.level === "string"
          ? "?material-level=" + encodeURIComponent(record.data.level)
          : "") +
        "#" +
        materialAnchor(record),
      filters: { ...host.filters, ...region(record.scope) },
    });
    added.add(identity(record));
  }
  const examQuestions = new Map<string, ContentKey[]>();
  for (const group of educationPages(projectEducation(records))) {
    for (const edition of group.entries) {
      const href = editionAddress(
        group.kind,
        group.territory,
        group.page,
        edition,
      );
      if (!(await isPage(href))) continue;
      const curricula = [
        ...edition.curricula,
        ...(edition.kind === "curriculum" ? [edition] : []),
      ];
      for (const variant of [edition, ...edition.translations]) {
        all.push({
          id: edition.id,
          revision: edition.revision,
          locale: variant.locale,
          title: short(variant.title, 240),
          kind: edition.kind,
          status: "published",
          href,
          translation:
            variant === edition
              ? undefined
              : { id: variant.id, revision: variant.revision },
          filters: {
            discipline: edition.disciplines,
            curriculum: keys(curricula),
            exam: edition.kind === "exam" ? keys([edition]) : [],
            ...region(edition.scope),
          },
        });
      }
      const original = byKey.get(identity(edition))!;
      if (edition.exam && edition.exam.policy !== "protected")
        for (const assessment of linked(original, "assessment")) {
          const approved = byKey.get(identity(assessment));
          if (!approved) continue;
          for (const question of linked(approved, "question")) {
            const group = examQuestions.get(identity(question)) ?? [];
            group.push(edition);
            examQuestions.set(identity(question), group);
          }
        }
    }
  }
  if (fixed) {
    // The bank has already excluded restricted, unreviewed, expired and unavailable questions.
    const translations = new Map<string, PublicRecord>();
    for (const record of records.filter((row) => row.kind === "translation")) {
      const original = linked(record, "original")[0];
      if (!original) continue;
      const key = identity(original) + ":" + record.locale;
      if (record.revision > (translations.get(key)?.revision ?? 0))
        translations.set(key, record);
    }
    for (const item of fixed) {
      const { key, facets, fragment } = item.row;
      if (!fragment) continue;
      const record = byKey.get(identity(key));
      if (!record)
        throw new Error("Question search is missing its approved source");
      for (const prompt of item.prompts) {
        const translation =
          prompt.locale !== record.locale
            ? translations.get(identity(key) + ":" + prompt.locale)
            : undefined;
        if (prompt.locale !== record.locale && !translation) continue;
        const href = fixedUrl(key, prompt.locale, prompt.translation);
        all.push({
          id: key.id,
          revision: key.revision,
          title: short(prompt.title, 240),
          locale: prompt.locale,
          kind: "question",
          status: "published",
          href,
          practice: href,
          translation: translation
            ? { id: translation.id, revision: translation.revision }
            : undefined,
          body: short(prompt.prompt, 2500),
          description: short(prompt.prompt, 160),
          filters: {
            discipline: list(facets.disciplines),
            course: keys(facets.courses),
            topic: keys(facets.topics),
            unit: keys(facets.units),
            curriculum: keys(facets.curricula),
            exam: keys([
              ...facets.exams,
              ...(examQuestions.get(identity(key)) ?? []),
            ]),
            level: [String(facets.level)],
            difficulty: [facets.difficulty],
            type: [facets.type],
            ...region(facets.scope),
          },
        });
      }
      added.add(identity(key));
    }
  }
  for (const rule of options.rules ?? []) {
    if (!byKey.has(identity(rule.key)))
      throw new Error("Generation rule search is missing its approved source");
    const facets = rule.facets;
    const href =
      "/practice/?rule=" +
      encodeURIComponent(rule.key.id) +
      "&revision=" +
      rule.key.revision;
    all.push({
      ...rule.key,
      title: short(rule.title, 240),
      locale: facets.locale,
      kind: "rule",
      status: "published",
      href,
      practice: href,
      filters: {
        discipline: list(facets.disciplines),
        course: keys(facets.courses),
        topic: keys(facets.topics),
        unit: keys(facets.units),
        curriculum: keys(facets.curricula),
        exam: keys(facets.exams),
        level: [String(facets.level)],
        difficulty: [facets.difficulty],
        type: [facets.type],
        ...region(facets.scope),
      },
    });
  }
  for (const record of records
    .filter((row) => row.kind === "translation")
    .sort((left, right) => right.revision - left.revision)) {
    const target = linked(record, "original")[0];
    if (!target || !added.has(identity(target))) continue;
    const base = all.find(
      (row) =>
        row.id === target.id &&
        row.revision === target.revision &&
        !row.translation,
    );
    if (
      !base ||
      base.kind === "question" ||
      base.locale === record.locale ||
      !(
        ["concept", "unit", "example", "explanation", "textbook"] as const
      ).some((kind) => kind === base.kind)
    )
      continue;
    if (
      all.some(
        (row) =>
          row.id === base.id &&
          row.revision === base.revision &&
          row.locale === record.locale,
      )
    )
      continue;
    const title =
      short(record.data.translatedTitle, 240) || short(record.title, 240);
    const body = short(record.data.body, 2400);
    const [path = base.href, anchor] = base.href.split("#", 2);
    all.push({
      ...base,
      title,
      locale: record.locale,
      body,
      href:
        path +
        (path.includes("?") ? "&" : "?") +
        "material-language=" +
        encodeURIComponent(record.locale) +
        "&material-translation=" +
        encodeURIComponent(identity(record)) +
        (anchor ? "#" + anchor : ""),
      description: short(body, 160),
      translation: { id: record.id, revision: record.revision },
    });
  }
  const published = new Map(
    all.filter((row) => !row.translation).map((row) => [keyOf(row), row]),
  );
  for (const withdrawn of verified.withdrawals) {
    const [kind] = withdrawn.id.split(":");
    if (
      ![
        "question",
        "unit",
        "concept",
        "example",
        "explanation",
        "course",
        "experiment",
      ].includes(kind!)
    )
      continue;
    if (withdrawn.revision === undefined) continue;
    const replacement = replacements.find(
      (item) =>
        identity(item.from) ===
        identity({ id: withdrawn.id, revision: withdrawn.revision! }),
    );
    const target = replacement && published.get(keyOf(replacement.to));
    const id = withdrawn.id,
      revision = withdrawn.revision;
    all.push({
      id,
      revision,
      kind: kind as SearchInput["kind"],
      status: "withdrawn",
      locale: target?.locale ?? "en",
      title: id,
      href: "/search/?library=1&s-status=withdrawn",
      replacement: target?.href,
      replacementKey: target ? keyOf(target) : undefined,
      filters: {},
    });
  }
  await writeSearchRelease(
    root,
    releaseId,
    policy.channel,
    all,
    labels,
    true,
    verified.withdrawals.map((row) =>
      row.revision ? keyOf({ id: row.id, revision: row.revision }) : row.id,
    ),
  );
  return async (meta, id) => {
    const paths = meta.path.replace(/^\/[a-z]{2,3}(?:-[a-z]{4})?(?=\/)/u, "");
    const prefix = meta.path.slice(0, meta.path.length - paths.length);
    const entries = all.filter(
      (row) =>
        row.status === "published" &&
        (meta.kind === "practice"
          ? ["question", "rule"].includes(row.kind)
          : meta.kind === "experiment"
            ? row.kind === "experiment" && row.href === paths
            : meta.kind === "textbook" &&
              Boolean(meta.course) &&
              (row.href === paths ||
                row.href.startsWith(
                  "/courses/" + encodeURIComponent(meta.course!) + "/units/",
                ))),
    );
    if (!entries.length) return undefined;
    const release = await writeSearchRelease(
      root,
      releaseId,
      policy.channel,
      entries.map((row) => ({
        ...row,
        href: prefix + row.href,
        practice: row.practice ? prefix + row.practice : undefined,
      })),
      {},
      false,
    );
    const name =
      "pack-" +
      id +
      "-" +
      createHash("sha256")
        .update(JSON.stringify(release.pointer))
        .digest("hex")
        .slice(0, 24) +
      ".json";
    await writeFile(
      join(root, "search-data", name),
      JSON.stringify(release.pointer),
    );
    return {
      path: assetRoot + name,
      files: searchAssets(release).map((path) => assetRoot + path),
    };
  };
}
