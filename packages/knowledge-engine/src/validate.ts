import { identity, key } from "../../content-schema/src/model.ts";
import {
  nodeKinds,
  relationId,
  relationTypes,
  type GraphNode,
  type Relation,
} from "./graph.ts";

export function validateRelations(nodes: GraphNode[], edges: Relation[]) {
  const exact = new Set<string>();
  for (const node of nodes) {
    const id = identity(node);
    if (
      !key.safeParse({ id: node.id, revision: node.revision }).success ||
      !nodeKinds.includes(node.kind) ||
      exact.has(id)
    )
      throw new Error("Invalid or duplicate graph node: " + id);
    exact.add(id);
  }
  const ids = new Set<string>();
  for (const edge of edges) {
    const source = identity(edge.source);
    const target = identity(edge.target);
    const id = relationId(edge);
    if (
      source === target ||
      !exact.has(source) ||
      !exact.has(target) ||
      !relationTypes.includes(edge.type) ||
      ids.has(id) ||
      (edge.direction === "both" &&
        !["related", "shared", "alternative"].includes(edge.type)) ||
      (edge.anyOf && edge.type !== "required") ||
      (edge.curriculum && !exact.has(identity(edge.curriculum)))
    )
      throw new Error("Invalid or duplicate graph relation: " + id);
    ids.add(id);
  }
}

export function validateCycles(edges: Relation[]) {
  for (const type of ["contains", "required", "replacement"] as const) {
    const exits = new Map<string, string[]>();
    const incoming = new Map<string, number>();
    for (const edge of edges) {
      if (edge.type !== type) continue;
      const source = identity(edge.source);
      const target = identity(edge.target);
      const targets = exits.get(source);
      if (targets) targets.push(target);
      else exits.set(source, [target]);
      if (!incoming.has(source)) incoming.set(source, 0);
      incoming.set(target, (incoming.get(target) ?? 0) + 1);
    }
    const queue = Array.from(incoming).flatMap(([id, count]) =>
      count === 0 ? [id] : [],
    );
    for (let index = 0; index < queue.length; index++) {
      for (const target of exits.get(queue[index]!) ?? []) {
        const count = incoming.get(target)! - 1;
        incoming.set(target, count);
        if (count === 0) queue.push(target);
      }
    }
    if (queue.length !== incoming.size)
      throw new Error("Circular graph relationship: " + type);
  }
}
