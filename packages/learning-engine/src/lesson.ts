import { translatedDrawing } from "./drawing-localization.ts";
import { identity, type ContentKey } from "../../content-schema/src/model.ts";
import type { PublicRecord } from "../../content-schema/src/publication.ts";
import {
  learningView,
  regionalView,
  type ParallelSegment,
} from "../../localization/src/content.ts";
import { direction } from "../../localization/src/messages.ts";
import { renderBlocks, safeReference } from "./blocks.ts";
import {
  conceptUrl,
  lessonUrl,
  linked,
  type LearningCatalog,
  type RouteEntry,
} from "./catalog.ts";

export const levels = ["easy", "standard", "expert"] as const;
type Level = (typeof levels)[number];
export type ReadingRoute =
  | {
      type: "unit";
      course: ContentKey;
      target: ContentKey;
      historical?: boolean;
    }
  | { type: "concept"; target: ContentKey; historical?: boolean };

export function restrictedRegion(record: PublicRecord) {
  const domain = record.data.domain;
  return (
    record.kind === "regionalContent" &&
    (["law", "medicine", "tax", "finance"].includes(String(domain)) ||
      record.disciplines.some((id) =>
        [
          "discipline:16",
          "discipline:17",
          "discipline:tax",
          "discipline:finance",
        ].includes(id),
      ))
  );
}
export function regionAt(record: PublicRecord, date: string) {
  if (
    record.kind !== "regionalContent" ||
    record.scope.kind === "international"
  )
    return undefined;
  return regionalView([record], {
    country: record.scope.country,
    subdivision:
      record.scope.kind === "subdivision"
        ? record.scope.subdivision
        : undefined,
    asOf: date,
  })[0];
}
function prose(record: PublicRecord) {
  return String(
    record.data.body ??
      record.data.note ??
      record.data.description ??
      record.data.definition ??
      "",
  );
}
function format(record: PublicRecord) {
  return record.data.format === "markdown" ? "markdown" : "text";
}
export async function headingVariants(
  catalog: LearningCatalog,
  original: PublicRecord,
) {
  const variants = await catalog.reading().variants(original);
  const signals = catalog.translations.filter(
    (row) => row.original.id === original.id,
  );
  const tags = new Set([
    original.locale,
    ...variants.map((row) => row.locale),
    ...signals.map((row) => row.locale),
  ]);
  return [...tags].map((tag) => {
    const view = learningView(
      [original, ...variants],
      original,
      { explanationLocale: tag },
      signals,
    ).explanation;
    const translated = view.state === "translated";
    return {
      tag,
      state: view.state,
      available: translated || tag === original.locale,
      title:
        translated && view.content
          ? String(view.content.data.translatedTitle)
          : original.title,
      summary:
        translated && view.content
          ? String(view.content.data.body)
          : String(original.data.summary ?? original.data.intro ?? ""),
      key:
        translated && view.content
          ? { id: view.content.id, revision: view.content.revision }
          : { id: original.id, revision: original.revision },
    };
  });
}
function explanationLevel(item: PublicRecord): Level | undefined {
  if (item.kind !== "explanation") return undefined;
  return levels.find((level) => level === item.data.level) ?? "standard";
}
export const materialAnchor = (key: ContentKey) =>
  identity(key).replace(/[:@]/g, "-");
const unique = (keys: ContentKey[]) => [
  ...new Map(keys.map((key) => [identity(key), key])).values(),
];

export function courseOutline(catalog: LearningCatalog, course: RouteEntry) {
  const members = new Map(course.units.map((key) => [key.id, key]));
  const children = new Map<string, RouteEntry[]>();
  const roots: RouteEntry[] = [];
  for (const key of course.units) {
    const node = catalog.info(key);
    if (!node || node.kind !== "unit") throw new Error("Invalid course unit");
    const parent = node.parent && members.get(node.parent.id);
    if (!parent || identity(parent) !== identity(node.parent!)) {
      roots.push(node);
      continue;
    }
    const group = children.get(identity(parent)) ?? [];
    group.push(node);
    children.set(identity(parent), group);
  }
  return { roots, children };
}

export async function resolveLesson(
  catalog: LearningCatalog,
  route: ReadingRoute,
  date: string,
) {
  const course = route.type === "unit" ? catalog.info(route.course) : undefined;
  const listed = course?.units.find((key) => key.id === route.target.id);
  if (catalog.isWithdrawn(route.target))
    return {
      state: "withdrawn" as const,
      replacement: catalog.replacement(route.target),
    };
  if (
    route.type === "unit" &&
    (!course ||
      course.kind !== "course" ||
      !listed ||
      (!route.historical && identity(listed) !== identity(route.target)))
  )
    return { state: "unavailable" as const };

  const reader = catalog.reading();
  const base = await reader.record(route.target);
  if (!base || base.kind !== route.type)
    return { state: "unavailable" as const };
  const items = await Promise.all(
    unique(linked(base, "material")).map(reader.record),
  );
  if (items.some((entry) => !entry)) return { state: "unavailable" as const };
  const lessons = items.filter(
    (entry): entry is PublicRecord => entry !== undefined,
  );

  async function mediaFor(item: PublicRecord) {
    const records = await Promise.all(
      unique(linked(item, "media")).map(reader.record),
    );
    const targets = await Promise.all(
      records.flatMap((asset) =>
        asset?.kind === "mediaReference"
          ? linked(asset, "media").map(reader.record)
          : asset
            ? [Promise.resolve(asset)]
            : [],
      ),
    );
    return [
      ...new Map(
        targets.flatMap((asset) =>
          asset && !catalog.isWithdrawn(asset)
            ? [[identity(asset), asset] as const]
            : [],
        ),
      ).values(),
    ];
  }

  async function drawingCopies(assets: PublicRecord[]) {
    const localized: Record<string, PublicRecord[]> = {};
    for (const asset of assets) {
      if (asset.kind !== "diagram" || !asset.data.drawing) continue;
      const copies: PublicRecord[] = [];
      for (const version of await reader.variants(asset)) {
        if (catalog.isWithdrawn(version)) continue;
        const view = translatedDrawing(asset, version);
        if (view) copies.push(view);
      }
      if (copies.length) localized[identity(asset)] = copies;
    }
    return localized;
  }
  async function material(original: PublicRecord, materialRole?: string) {
    const id = materialAnchor(original);
    const region = regionAt(original, date);
    const hidden =
      original.kind === "regionalContent" &&
      (restrictedRegion(original) || !region || !region.content);
    const alternates = hidden ? [] : await reader.variants(original);
    const signals = catalog.translations.filter(
      (entry) => entry.original.id === original.id,
    );
    const tags = new Set([
      original.locale,
      ...alternates.map((entry) => entry.locale),
      ...signals.map((entry) => entry.locale),
    ]);
    const relevant = [original, ...alternates];
    const views = [...tags].map((tag) => {
      const result = learningView(
        relevant,
        original,
        { explanationLocale: tag },
        signals,
      ).explanation;
      if (result.state === "unavailable")
        return { tag, state: result.state, available: false as const };
      const isTranslation = result.state === "translated";
      const segmentMismatch =
        isTranslation &&
        original.data.segment !== undefined &&
        result.content.data.segment !== original.data.segment;
      if ((!isTranslation && tag !== original.locale) || segmentMismatch) {
        return {
          tag,
          available: false as const,
          state: segmentMismatch
            ? ("unsupported-locale" as const)
            : result.state,
        };
      }
      const content = result.content;
      const title = isTranslation
        ? String(content.data.translatedTitle)
        : original.title;
      return {
        available: true as const,
        tag: content.locale,
        dir: direction(content.locale),
        title,
        state: result.state,
        key: { id: content.id, revision: content.revision },
        body: hidden
          ? undefined
          : renderBlocks(prose(content), format(content), id + "-" + tag),
        sources: content.sources.map((source) => ({
          ...source,
          href: safeReference(source.locator),
        })),
      };
    });
    const assets = hidden ? [] : await mediaFor(original);
    const variantKeys = views.flatMap((item) =>
      original.data.segment && item.available && item.state === "translated"
        ? [
            {
              record: item.key,
              locale: item.tag,
              segment: String(original.data.segment ?? "body"),
            },
          ]
        : [],
    );
    const parallel: ParallelSegment = {
      id,
      original: {
        record: { id: original.id, revision: original.revision },
        segment: String(original.data.segment ?? "body"),
      },
      equivalents: variantKeys,
    };
    return {
      id,
      kind: original.kind,
      title: original.title,
      locale: original.locale,
      level: explanationLevel(original),
      views,
      parallel,
      role:
        materialRole ??
        (typeof original.data.role === "string"
          ? original.data.role
          : undefined),
      region: region && { ...region, content: undefined },
      hidden,
      glossary:
        original.kind === "glossary" ? String(original.data.term) : undefined,
      reference:
        original.kind === "reference" || original.kind === "learningResource"
          ? safeReference(String(original.data.locator ?? ""))
          : undefined,
      media: assets,
      drawingCopies: await drawingCopies(assets),
    };
  }
  const groupedMaterials = await Promise.all(
    lessons.map(async (item) => {
      const primary = linked(item, "solution")[0];
      const solutions = unique([
        ...(primary ? [primary] : []),
        ...linked(item, "alternativeSolution"),
      ]);
      return Promise.all([
        material(item),
        ...solutions.map(async (key) => {
          const solution = await reader.record(key);
          if (solution?.kind !== "answerExplanation")
            throw new Error("Invalid worked example solution");
          return material(
            solution,
            primary && identity(primary) === identity(key)
              ? undefined
              : "alternativeSolution",
          );
        }),
      ]);
    }),
  );
  const displayItems = [
    ...new Map(groupedMaterials.flat().map((item) => [item.id, item])).values(),
  ];

  async function reference(key: ContentKey, reason?: string) {
    const item = await reader.record(key);
    if (!item) return undefined;
    const level =
      typeof item.data.level === "number" ? item.data.level : undefined;
    return {
      title: item.title,
      locale: item.locale,
      kind: item.kind,
      target: key,
      reasons: reason,
      level,
      subjects: item.disciplines
        .map((id) => catalog.revisions(id)[0])
        .filter(Boolean),
      href:
        item.kind === "concept"
          ? conceptUrl(
              key,
              catalog.revisions(key.id)[0]?.revision !== key.revision,
            )
          : undefined,
    };
  }
  const objectives = (
    await Promise.all(linked(base, "objective").map(reader.record))
  ).flatMap((item) =>
    item?.kind === "learningObjective"
      ? [{ text: String(item.data.outcome), locale: item.locale }]
      : [],
  );
  const prerequisites = (
    await Promise.all(
      unique([
        ...linked(base, "prerequisite"),
        ...(course &&
        listed &&
        identity(listed) === identity(base) &&
        identity(course.units[0]!) === identity(base)
          ? linked((await reader.record(course))!, "prerequisites")
          : []),
      ]).map(async (key) => {
        const relation = await reader.record(key);
        if (relation?.kind !== "prerequisite") return reference(key);
        const required = linked(relation, "requires")[0];
        const from = linked(relation, "from")[0];
        if (!required || !from || identity(from) !== identity(base))
          return undefined;
        return reference(required, String(relation.data.reason));
      }),
    )
  ).filter((item) => item !== undefined);
  const related = (
    await Promise.all(
      unique([...linked(base, "concept"), ...linked(base, "related")]).map(
        (key) => reference(key),
      ),
    )
  ).filter((item) => item !== undefined);
  const nextPosition =
    course?.units.findIndex((key) => key.id === base.id) ?? -1;
  const revisionList = catalog.revisions(base.id);
  const siblings = course ? course.units : [];
  const navItem = (key?: ContentKey) =>
    key && course
      ? {
          title: catalog.info(key)!.title,
          locale: catalog.info(key)!.locale,
          href: lessonUrl(course, key),
        }
      : undefined;
  const references = {
    question: linked(base, "question")
      .map((key) => catalog.info(key))
      .filter((entry) => entry !== undefined),
    experiment: linked(base, "experiment")
      .map((key) => catalog.info(key))
      .filter((entry) => entry !== undefined),
  };
  const courseDetails = course ? await reader.record(course) : undefined;
  const assets = await mediaFor(base);
  return {
    state: "ready" as const,
    base,
    baseVariants: await headingVariants(catalog, base),
    course,
    displayItems,
    objectives,
    prerequisites,
    related,
    references,
    assets,
    drawingCopies: await drawingCopies(assets),
    level:
      typeof base.data.level === "number"
        ? base.data.level
        : typeof courseDetails?.data.level === "number"
          ? courseDetails.data.level
          : undefined,
    latest: revisionList[0]?.revision ?? base.revision,
    revisions: revisionList,
    next: navItem(siblings[nextPosition + 1]),
    previous: navItem(siblings[nextPosition - 1]),
    subjects: unique([
      ...(course?.subject ? [course.subject] : []),
      ...(course?.topic ? [course.topic] : []),
      ...base.disciplines.flatMap((id) => catalog.revisions(id)[0] ?? []),
    ])
      .map(catalog.info)
      .filter((item) => item !== undefined),
    stats: { shards: reader.shards() },
    regionPolicy: date,
  };
}
export type LessonView = Extract<
  Awaited<ReturnType<typeof resolveLesson>>,
  { state: "ready" }
>;
