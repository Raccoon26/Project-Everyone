import { identity, type ContentKey } from "../../content-schema/src/model.ts";
import type { PublicRecord } from "../../content-schema/src/publication.ts";
import { questionDetails } from "../../content-schema/src/questions.ts";
import {
  conceptUrl,
  lessonUrl,
  textbookUrl,
} from "../../learning-engine/src/catalog.ts";
import {
  indexGraph,
  nodeKinds,
  reference,
  relationId,
  type GraphNode,
  type Relation,
  type RelationType,
} from "./graph.ts";
import { validateCycles, validateRelations } from "./validate.ts";

const string = (value: unknown) =>
  typeof value === "string" ? value : undefined;

const linkTypes = new Map<string, RelationType>([
  ["topic", "contains"],
  ["units", "contains"],
  ["subject", "contains"],
  ["parent", "contains"],
  ["concept", "contains"],
  ["objective", "objective"],
  ["prerequisite", "required"],
  ["prerequisites", "required"],
  ["related", "related"],
  ["relatedDiscipline", "related"],
  ["material", "resource"],
  ["question", "resource"],
  ["experiment", "application"],
  ["framework", "curriculum"],
  ["mapping", "curriculum"],
  ["sequence", "curriculum"],
  ["assessment", "exam"],
  ["levelFramework", "curriculum"],
]);

type RecordInput = Pick<
  PublicRecord,
  | "id"
  | "revision"
  | "kind"
  | "title"
  | "locale"
  | "scope"
  | "links"
  | "disciplines"
  | "impact"
> & {
  data: Record<string, unknown>;
};

export function graphRecord(record: PublicRecord): RecordInput | undefined {
  if (
    !nodeKinds.some((kind) => kind === record.kind) &&
    ![
      "translation",
      "prerequisite",
      "relatedConcept",
      "knowledgeRelation",
      "gradingContract",
    ].includes(record.kind)
  )
    return undefined;
  if (record.kind === "assessment" && record.data.disclosure === "protected")
    return undefined;
  const {
    id,
    revision,
    kind,
    title,
    locale,
    scope,
    links,
    disciplines,
    impact,
  } = record;
  const fields = [
    "level",
    "summary",
    "intro",
    "outcome",
    "body",
    "dates",
    "translatedTitle",
    "reason",
    "requirement",
    "anyOf",
    "pathway",
    "relation",
    "effectiveFrom",
    "effectiveUntil",
    "order",
    "year",
    "levelCode",
    "period",
  ];
  const data: Record<string, unknown> = {};
  for (const field of fields)
    if (field in record.data && (field !== "body" || kind === "definition"))
      data[field] = record.data[field];
  if (record.kind === "question") {
    const practice = questionDetails.safeParse(record.data.practice);
    if (!practice.success || practice.data.mode === "restricted")
      return undefined;
    data.level = practice.data.level;
    data.dates = practice.data.validity;
  }
  if (record.kind === "gradingContract") {
    const policy = record.data.policy as { reveal?: string } | undefined;
    if (policy?.reveal !== "protected") return undefined;
  }
  return {
    id,
    revision,
    kind,
    title,
    locale,
    scope,
    links,
    disciplines,
    impact,
    data,
  };
}

export function projectGraph(
  release: string,
  records: Iterable<RecordInput>,
  replacements: readonly { from: ContentKey; to: ContentKey }[] = [],
) {
  const nodes = new Map<string, GraphNode>();
  const input = Array.from(records);
  const protectedPolicies = new Set(
    input.filter(({ kind }) => kind === "gradingContract").map(identity),
  );
  const edges = new Map<string, Relation>();
  const studyCourses = new Map<string, ContentKey>();
  const definitions = new Map<string, string>();
  const node = (item: ContentKey) => nodes.get(identity(item));
  for (const item of input) {
    const kind = nodeKinds.find((value) => item.kind === value);
    if (!kind) continue;
    if (
      kind === "question" &&
      item.links.some(
        ({ role, target }) =>
          (role === "grading" || role === "gradingAlternative") &&
          protectedPolicies.has(identity(target)),
      )
    )
      continue;
    const id = identity(item);
    if (nodes.has(id)) throw new Error("Duplicate graph revision: " + id);
    if (kind === "course")
      for (const link of item.links)
        if (link.role === "units" && !studyCourses.has(identity(link.target)))
          studyCourses.set(identity(link.target), reference(item));
    if (kind === "definition" && typeof item.data.body === "string") {
      for (const link of item.links)
        if (link.role === "concept" && !definitions.has(identity(link.target)))
          definitions.set(identity(link.target), item.data.body.slice(0, 800));
    }
    const dates = item.data.dates as Record<string, unknown> | undefined;
    nodes.set(id, {
      ...reference(item),
      title: item.title,
      kind,
      locale: item.locale,
      translations: Object.create(null) as Record<string, string>,
      disciplines: [
        ...new Set([
          ...item.disciplines,
          ...item.links
            .filter(
              ({ role, target }) =>
                role === "subject" && target.id.startsWith("discipline:"),
            )
            .map(({ target }) => target.id),
        ]),
      ],
      scope: item.scope,
      level: typeof item.data.level === "number" ? item.data.level : undefined,
      impact: item.impact,
      summary: string(
        item.data.summary ?? item.data.intro ?? item.data.outcome,
      )?.slice(0, 800),
      order: typeof item.data.order === "number" ? item.data.order : undefined,
      year: typeof item.data.year === "number" ? item.data.year : undefined,
      levelCode: string(item.data.levelCode),
      period: string(item.data.period),
      dates: dates
        ? {
            effectiveFrom: string(dates.effectiveOn),
            effectiveUntil: string(dates.endsBefore),
            reviewBy: string(dates.reviewBy),
          }
        : undefined,
    });
  }
  const translated = new Map<string, number>();
  const disciplines = new Map<string, GraphNode>();
  for (const item of nodes.values())
    if (
      item.kind === "discipline" &&
      (disciplines.get(item.id)?.revision ?? 0) < item.revision
    )
      disciplines.set(item.id, item);
  const target = (item: RecordInput, role: string) =>
    item.links.find((link) => link.role === role)?.target;
  function connect(edge: Relation) {
    const source = node(edge.source);
    const destination = node(edge.target);
    if (!source) return;
    if (!destination) {
      if (edge.type === "required") source.unavailable = true;
      return;
    }
    if (
      edge.direction === "both" &&
      identity(edge.source) > identity(edge.target)
    )
      edge = { ...edge, source: edge.target, target: edge.source };
    const id = relationId(edge);
    const previous = edges.get(id);
    if (
      previous?.record &&
      edge.record &&
      previous.record.id !== edge.record.id
    )
      throw new Error("Duplicate registered knowledge relation: " + id);
    if (!previous || (!previous.record && edge.record)) edges.set(id, edge);
  }
  for (const item of input) {
    const source = reference(item);
    const from = node(source);
    if (from) {
      const course = studyCourses.get(identity(from));
      if (course) {
        from.href = lessonUrl(course, from, true);
        from.disciplines = [
          ...new Set([
            ...from.disciplines,
            ...(node(course)?.disciplines ?? []),
          ]),
        ];
      }
      if (from.kind === "course") from.href = textbookUrl(from);
      if (from.kind === "concept") {
        from.href = conceptUrl(from, true);
        from.summary = definitions.get(identity(from)) ?? from.summary;
        for (const discipline of from.disciplines) {
          const member = disciplines.get(discipline);
          if (member)
            connect({
              type: from.disciplines.length > 1 ? "shared" : "contains",
              source: reference(member),
              target: source,
              direction: from.disciplines.length > 1 ? "both" : undefined,
            });
        }
      }
      for (const [index, link] of item.links.entries()) {
        const destination = node(link.target);
        const base = linkTypes.get(link.role);
        if (
          !base ||
          (base === "required" && link.target.id.startsWith("prerequisite:"))
        )
          continue;
        let type = base;
        let reverse = ["subject", "parent", "topic"].includes(link.role);
        if (link.role === "concept" && !["unit", "topic"].includes(from.kind)) {
          reverse = true;
          const roles: Partial<Record<GraphNode["kind"], RelationType>> = {
            definition: "resource",
            explanation: "resource",
            example: "example",
            proof: "proof",
            experiment: "application",
            learningObjective: "objective",
            assessment: "exam",
          };
          type = roles[from.kind] ?? "resource";
        }
        if (link.role === "material" && destination?.kind === "example")
          type = "example";
        if (link.role === "material" && destination?.kind === "proof")
          type = "proof";
        if (from.kind === "assessment" && link.role === "question")
          type = "exam";
        if (link.role === "sequence") type = "contains";
        connect({
          type,
          source: reverse ? link.target : source,
          target: reverse ? source : link.target,
          direction: type === "related" ? "both" : undefined,
          order:
            link.role === "units" || link.role === "sequence"
              ? index
              : undefined,
        });
      }
      continue;
    }
    if (item.kind === "translation") {
      const original = target(item, "original");
      const entry = original && node(original);
      const id = entry && identity(entry) + "/" + item.locale;
      if (
        entry &&
        id &&
        item.locale !== entry.locale &&
        (translated.get(id) ?? 0) < item.revision &&
        typeof item.data.translatedTitle === "string"
      ) {
        entry.translations[item.locale] = item.data.translatedTitle;
        translated.set(id, item.revision);
      }
      continue;
    }
    if (item.kind === "gradingContract") continue;
    const ends =
      item.kind === "relatedConcept"
        ? item.links
            .filter(({ role }) => role === "concept")
            .map(({ target }) => target)
        : [
            target(item, "from"),
            target(item, item.kind === "prerequisite" ? "requires" : "to"),
          ];
    if (!ends[0] || !ends[1]) continue;
    const type: RelationType =
      item.kind === "prerequisite"
        ? item.data.requirement === "recommended"
          ? "recommended"
          : "required"
        : item.kind === "relatedConcept"
          ? "related"
          : (item.data.relation as RelationType);
    connect({
      type,
      source: ends[0],
      target: ends[1],
      record: source,
      scope: item.scope,
      curriculum: target(item, "curriculum"),
      direction: ["related", "shared", "alternative"].includes(type)
        ? "both"
        : undefined,
      reason: string(item.data.reason),
      anyOf: string(item.data.anyOf),
      pathway: string(item.data.pathway),
      effectiveFrom: string(item.data.effectiveFrom),
      effectiveUntil: string(item.data.effectiveUntil),
    });
  }
  for (const { from, to } of replacements)
    connect({ type: "replacement", source: from, target: to });

  const result = [...nodes.values()];
  const relationships = [...edges.values()];
  validateRelations(result, relationships);
  validateCycles(relationships);
  return indexGraph(release, result, relationships);
}
