import { z } from "zod";
import { validateFoundationRegistry } from "./index.ts";
import { buildCatalog, parseLegacyNavigation } from "./navigation-legacy.ts";
import {
  type ContentRecord,
  type Registry,
  registryHeader,
  aliasSchema,
} from "./model.ts";
import { indexRecords, isWithdrawn, validateRegistry } from "./validation.ts";

const groupSchema = z.array(
  z.strictObject({ name: z.string().min(1), ids: z.array(z.string()).min(1) }),
);
const baselineDate = "2026-12-13";
type Fixture = {
  disciplines: unknown[];
  subjects: unknown[];
  topics: unknown[];
  courses: unknown[];
  aliases?: unknown[];
};

export function upgradeNavigation(
  foundation: unknown,
  listing: { subjects: unknown[]; topics: unknown[]; courses: unknown[] },
  rawGroups: unknown,
  overlay: unknown,
  fixture?: Fixture | null,
) {
  const legacy = validateFoundationRegistry(foundation);
  const rows = parseLegacyNavigation(
    [...legacy.disciplines, ...(fixture?.disciplines ?? [])],
    {
      subjects: [...listing.subjects, ...(fixture?.subjects ?? [])],
      topics: [...listing.topics, ...(fixture?.topics ?? [])],
      courses: [...listing.courses, ...(fixture?.courses ?? [])],
    },
  );
  const synthetic = new Set(
    fixture
      ? [...fixture.disciplines, ...fixture.topics, ...fixture.courses].map(
          (entry) => (entry as { id: string }).id,
        )
      : [],
  );
  const add = (
    base: Pick<
      ContentRecord,
      "id" | "kind" | "title" | "slug" | "visibility" | "data" | "links"
    >,
  ): ContentRecord => ({
    ...base,
    revision: 1,
    locale: legacy.settings.displayLocale,
    scope: { kind: "international" },
    purpose: "listing",
    origin: synthetic.has(base.id) ? "test" : "authored",
    author: "legacy-catalog",
    state: "DRAFT",
    risk: "standard",
    createdOn: baselineDate,
    changedOn: baselineDate,
    change: "initial",
    reason: "Imported the existing navigation listing",
    impact: "none",
    relearn: false,
    disciplines: [],
  });
  const link = (role: string, id: string) => ({
    role,
    target: { id, revision: 1 },
  });
  const records: ContentRecord[] = [];
  for (const row of rows.disciplines) {
    const profile = rows.profiles.get(row.id);
    records.push(
      add({
        id: row.id,
        kind: "discipline",
        title: row.name,
        slug: profile?.slug ?? "field-" + row.id.slice("discipline:".length),
        visibility: profile?.visibility ?? "listed",
        data: { intro: profile?.intro ?? "학문 소개를 준비 중입니다." },
        links: (profile?.related ?? []).map((id) =>
          link("relatedDiscipline", id),
        ),
      }),
    );
  }
  for (const { id, subjectId, slug, name, intro, visibility } of rows.topics) {
    records.push(
      add({
        id,
        kind: "topic",
        slug,
        title: name,
        visibility,
        data: { intro },
        links: [link("subject", subjectId)],
      }),
    );
  }
  for (const {
    id,
    subjectId,
    topicId,
    slug,
    name,
    visibility,
    ...data
  } of rows.courses) {
    records.push(
      add({
        id,
        kind: "course",
        slug,
        title: name,
        visibility,
        data,
        links: [
          link("subject", subjectId),
          ...(topicId ? [link("topic", topicId)] : []),
        ],
      }),
    );
  }
  const native = registryHeader.parse(overlay);
  const registry = validateRegistry({
    ...native,
    locales: [...new Set([...legacy.locales, ...native.locales])],
    countries: [
      ...new Set([
        ...legacy.regions
          .filter(({ parent }) => !parent)
          .map(({ code }) => code),
        ...native.countries,
      ]),
    ],
    subdivisions: [
      ...legacy.regions.flatMap(({ code, parent }) =>
        parent ? [{ code, parent }] : [],
      ),
      ...native.subdivisions,
    ],
    migrations: [
      { from: 1, to: 2, strategy: "preserve-identity-amend-status" },
    ],
    aliases: [
      ...native.aliases,
      ...z.array(aliasSchema).parse(fixture?.aliases ?? []),
    ],
    records: [...records, ...native.records],
  });
  const groups = groupSchema.parse(rawGroups);
  const grouped = groups.flatMap(({ ids }) => ids);
  const { history } = indexRecords(registry.records);
  if (
    new Set(grouped).size !== grouped.length ||
    grouped.some((id) => !history.has(id))
  ) {
    throw new Error("Navigation groups must reference distinct registered IDs");
  }
  return { registry, groups, legacyArchive: legacy };
}

export function projectNavigation(registry: Registry, includeTest = false) {
  const { history } = indexRecords(registry.records);
  const listings = [...history.values()].flatMap((series) => {
    const latest = series.at(-1)!;
    if (
      latest.purpose !== "listing" ||
      (!includeTest && latest.origin === "test") ||
      isWithdrawn(registry, latest)
    )
      return [];
    return [latest];
  });
  const live = new Set(listings.map(({ id }) => id));
  const related = (record: ContentRecord, role: string) =>
    record.links
      .filter((item) => item.role === role)
      .map(({ target }) => target.id);
  const disciplines = listings.filter(({ kind }) => kind === "discipline");
  const activeTopics = listings.filter(
    (record) =>
      record.kind === "topic" && live.has(related(record, "subject")[0]!),
  );
  const activeTopicIds = new Set(activeTopics.map(({ id }) => id));
  const catalog = buildCatalog(
    disciplines.map(({ id, title }) => ({ id, name: title })),
    {
      subjects: disciplines.map((record) => ({
        id: record.id,
        slug: record.slug,
        intro: record.data.intro,
        visibility: record.visibility,
        related: related(record, "relatedDiscipline").filter((id) =>
          live.has(id),
        ),
      })),
      topics: activeTopics.map((record) => ({
        id: record.id,
        slug: record.slug,
        name: record.title,
        intro: record.data.intro,
        visibility: record.visibility,
        subjectId: related(record, "subject")[0],
      })),
      courses: listings
        .filter((record) => {
          const topic = related(record, "topic")[0];
          return (
            record.kind === "course" &&
            live.has(related(record, "subject")[0]!) &&
            (!topic || activeTopicIds.has(topic))
          );
        })
        .map((record) => ({
          id: record.id,
          slug: record.slug,
          name: record.title,
          ...record.data,
          visibility: record.visibility,
          subjectId: related(record, "subject")[0],
          topicId: related(record, "topic")[0],
        })),
    },
  );
  const byId = new Map(
    [...catalog.subjects, ...catalog.topics, ...catalog.courses].map(
      ({ id, href, name }) => [id, { href, name }],
    ),
  );
  const canonical = new Set(
    [...byId.values()].map(({ href }) => decodeURIComponent(href)),
  );
  const aliases = registry.aliases.flatMap(({ from, to }) => {
    const target = byId.get(to);
    const decoded = decodeURIComponent(from);
    if (!target) return [];
    const segments = decoded.split("/").filter(Boolean);
    if (
      canonical.has(decoded) ||
      (segments[0] === "courses" && segments.length !== 2)
    ) {
      throw new Error(
        "Alias would shadow a canonical or reserved route: " + decoded,
      );
    }
    return [{ from: decoded, ...target }];
  });
  return { catalog, aliases };
}
