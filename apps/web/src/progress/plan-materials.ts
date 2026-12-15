import {
  identity,
  type ContentKey,
} from "../../../../packages/content-schema/src/model.ts";
import { openGraph } from "../../../../packages/knowledge-engine/src/assets.ts";
import {
  applies,
  inEffect,
  matchesScope,
  type GraphNode,
} from "../../../../packages/knowledge-engine/src/graph.ts";
import type { Context } from "../../../../packages/progress-engine/src/model.ts";

export function planMaterials(root: HTMLElement, asOf: string) {
  const { release, knowledgeHash } = root.dataset;
  let knowledge: ReturnType<typeof openGraph> | undefined;
  function graphReader() {
    if (!release || !knowledgeHash) return undefined;
    return (knowledge ??= openGraph(
      new URL("/knowledge-data/manifest.json", location.href),
      release,
      "test",
      knowledgeHash,
    ).catch((error: unknown) => {
      knowledge = undefined;
      throw error;
    }));
  }
  async function node(key: ContentKey, context: Context) {
    const found = await (await graphReader())?.node(key);
    if (
      found?.href &&
      matchesScope(found.scope, { ...context, asOf }) &&
      inEffect(found.dates, asOf)
    )
      return found;
    return undefined;
  }
  async function units(context: Context, pages: number) {
    const graph = await graphReader();
    const found: { item: GraphNode; prerequisites: ContentKey[] }[] = [];
    if (!graph) return { found, partial: false };
    const { unit, course, discipline } = context;
    const refs = new Map<string, ContentKey>();
    if (unit) refs.set(identity(unit), unit);
    let position: number | undefined = unit ? undefined : 0;
    for (let count = 0; position !== undefined && count < pages; count++) {
      if (course) {
        const edges = await graph.adjacent(course, position);
        for (const edge of edges.items)
          if (
            identity(edge.source) === identity(course) &&
            edge.type === "contains" &&
            edge.target.id.startsWith("unit:")
          )
            refs.set(identity(edge.target), edge.target);
        position = edges.next;
      } else {
        const batch = await graph.list(
          discipline ? "in:" + discipline : "unit",
          position,
        );
        for (const ref of batch.items)
          if (ref.id.startsWith("unit:")) refs.set(identity(ref), ref);
        position = batch.next;
      }
    }
    for (const ref of refs.values()) {
      const item = await node(ref, context);
      if (!item) continue;
      const prerequisites: ContentKey[] = [];
      let cursor: number | undefined = 0;
      do {
        const edges = await graph.adjacent(item, cursor);
        for (const edge of edges.items)
          if (
            edge.type === "required" &&
            identity(edge.source) === identity(item) &&
            !edge.anyOf &&
            applies(edge, { ...context, asOf }) &&
            edge.target.id.startsWith("unit:")
          )
            prerequisites.push(edge.target);
        cursor = edges.next;
      } while (cursor !== undefined);
      found.push({ item, prerequisites });
    }
    return { found, partial: position !== undefined };
  }
  return { node, units };
}
