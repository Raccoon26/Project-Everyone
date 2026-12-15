import {
  identity,
  type ContentKey,
  type ContentRecord,
} from "../../content-schema/src/model.ts";

export const nodeKinds = [
  "discipline",
  "topic",
  "course",
  "unit",
  "concept",
  "learningObjective",
  "curriculum",
  "curriculumMapping",
  "levelFramework",
  "exam",
  "examFramework",
  "definition",
  "explanation",
  "proof",
  "derivation",
  "example",
  "summary",
  "glossary",
  "question",
  "assessment",
  "experiment",
  "learningResource",
  "regionalContent",
  "reference",
] as const;

export const relationTypes = [
  "contains",
  "required",
  "recommended",
  "related",
  "shared",
  "objective",
  "application",
  "example",
  "proof",
  "resource",
  "alternative",
  "curriculum",
  "exam",
  "replacement",
] as const;

export type RelationType = (typeof relationTypes)[number];
export type Scope = ContentRecord["scope"];
export type GraphContext = {
  country?: string;
  subdivision?: string;
  curriculum?: ContentKey;
  pathway?: string;
  asOf: string;
};

export type GraphNode = ContentKey & {
  kind: (typeof nodeKinds)[number];
  title: string;
  locale: string;
  translations: Record<string, string>;
  scope: Scope;
  disciplines: string[];
  level?: number;
  summary?: string;
  href?: string;
  dates?: {
    effectiveFrom?: string;
    effectiveUntil?: string;
    reviewBy?: string;
  };
  impact?: ContentRecord["impact"];
  unavailable?: boolean;
  order?: number;
  year?: number;
  levelCode?: string;
  period?: string;
};

export type Relation = {
  type: RelationType;
  source: ContentKey;
  target: ContentKey;
  direction?: "both";
  reason?: string;
  record?: ContentKey;
  scope?: Scope;
  curriculum?: ContentKey;
  pathway?: string;
  anyOf?: string;
  order?: number;
  effectiveFrom?: string;
  effectiveUntil?: string;
};

export const reference = ({ id, revision }: ContentKey): ContentKey => ({
  id,
  revision,
});

export const relationId = (edge: Relation) =>
  JSON.stringify([
    edge.type,
    identity(edge.source),
    identity(edge.target),
    edge.anyOf ?? "",
    edge.scope ?? null,
    edge.curriculum ? identity(edge.curriculum) : "",
    edge.pathway ?? "",
    edge.effectiveFrom ?? "",
    edge.effectiveUntil ?? "",
  ]);

export function matchesScope(scope: Scope, context: GraphContext) {
  return (
    scope.kind === "international" ||
    ("country" in scope &&
      scope.country === context.country &&
      (!("subdivision" in scope) || scope.subdivision === context.subdivision))
  );
}

export function inEffect(dates: GraphNode["dates"], asOf: string) {
  return (
    (!dates?.effectiveFrom || dates.effectiveFrom <= asOf) &&
    (!dates?.effectiveUntil || asOf < dates.effectiveUntil) &&
    (!dates?.reviewBy || asOf < dates.reviewBy)
  );
}

export function applies(edge: Relation, context: GraphContext) {
  return (
    (!edge.scope || matchesScope(edge.scope, context)) &&
    (!edge.curriculum ||
      Boolean(
        context.curriculum &&
        identity(edge.curriculum) === identity(context.curriculum),
      )) &&
    (!edge.pathway || edge.pathway === context.pathway) &&
    inEffect(edge, context.asOf)
  );
}

export type Neighborhood = { items: Relation[]; next?: number };

export interface GraphReader {
  release: string;
  node(key: ContentKey, signal?: AbortSignal): Promise<GraphNode | undefined>;
  latest(id: string, signal?: AbortSignal): Promise<GraphNode | undefined>;
  adjacent(
    key: ContentKey,
    page?: number,
    signal?: AbortSignal,
  ): Promise<Neighborhood>;
  list(
    group: string,
    page?: number,
    signal?: AbortSignal,
  ): Promise<{ items: ContentKey[]; next?: number }>;
}

function add<T>(index: Map<string, T[]>, id: string, value: T) {
  const items = index.get(id);
  if (items) items.push(value);
  else index.set(id, [value]);
}

export const edgePageSize = 48;
export const nodePageSize = 64;

export function indexGraph(
  release: string,
  nodes: GraphNode[],
  edges: Relation[],
) {
  const exact = new Map<string, GraphNode>();
  const active = new Map<string, GraphNode>();
  const adjacency = new Map<string, Relation[]>();
  const groups = new Map<string, ContentKey[]>();
  for (const node of nodes) {
    exact.set(identity(node), node);
    if ((active.get(node.id)?.revision ?? 0) < node.revision)
      active.set(node.id, node);
  }
  for (const edge of edges) {
    add(adjacency, identity(edge.source), edge);
    add(adjacency, identity(edge.target), edge);
  }
  for (const node of active.values()) {
    const ref = reference(node);
    add(groups, node.kind, ref);
    if (node.level !== undefined) add(groups, "level:" + node.level, ref);
    for (const discipline of node.disciplines)
      add(groups, "in:" + discipline, ref);
  }
  return {
    release,
    exact,
    active,
    adjacency,
    groups,
    async node(key) {
      return exact.get(identity(key));
    },
    async latest(id) {
      return active.get(id);
    },
    async adjacent(key, page = 0) {
      const entries = adjacency.get(identity(key)) ?? [];
      return pageOf(entries, page, edgePageSize);
    },
    async list(group, page = 0) {
      return pageOf(groups.get(group) ?? [], page, nodePageSize);
    },
  } satisfies GraphReader & {
    exact: Map<string, GraphNode>;
    active: Map<string, GraphNode>;
    adjacency: Map<string, Relation[]>;
    groups: Map<string, ContentKey[]>;
  };
}

export function pageOf<T>(entries: T[], page: number, size: number) {
  const start = page * size;
  return {
    items: entries.slice(start, start + size),
    next: start + size < entries.length ? page + 1 : undefined,
  };
}

export type GraphIndex = ReturnType<typeof indexGraph>;
