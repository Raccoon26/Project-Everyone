import { identity, type ContentKey } from "../../content-schema/src/model.ts";
import {
  applies,
  inEffect,
  matchesScope,
  reference,
  type GraphContext,
  type GraphNode,
  type GraphReader,
  type Relation,
} from "./graph.ts";

export type LearningState =
  | "unavailable"
  | "review"
  | "relearn"
  | "supported"
  | "insufficient"
  | "complete"
  | "learning"
  | "unobserved";

export type Evidence = {
  state: LearningState;
  reported?: boolean;
  observations?: number;
  errors?: number;
  due?: number;
};

export type PathStep = {
  node: GraphNode;
  requires: ContentKey[];
  role: "goal" | "required" | "included";
  evidence: Evidence;
};

type Block = {
  owner: ContentKey;
  reason: "unavailable" | "scope" | "cycle" | "budget";
};
export type Path = {
  goal: ContentKey;
  steps: PathStep[];
  recommended: GraphNode[];
  blocked: Block[];
  choices: number;
  complete: boolean;
};

export const pathAlgorithm = 1;
export const emptyEvidence: Evidence = { state: "unobserved" };
type PathOptions = {
  context: GraphContext;
  evidence?: (key: ContentKey) => Evidence;
  alternative?: number;
  signal?: AbortSignal;
  nodeBudget?: number;
  edgeBudget?: number;
};

export async function learningPath(
  graph: GraphReader,
  goal: ContentKey,
  options: PathOptions,
): Promise<Path> {
  const {
    context,
    signal,
    evidence = () => emptyEvidence,
    alternative = 0,
  } = options;
  const nodes = new Map<string, Promise<GraphNode | undefined>>();
  const visiting = new Set<string>();
  const complete = new Set<string>();
  const recommended = new Map<string, GraphNode>();
  const blocked: Block[] = [];
  const steps: PathStep[] = [];
  let edgesLeft = options.edgeBudget ?? 4000;
  let choices = 0;
  const nodeBudget = options.nodeBudget ?? 600;
  function get(key: ContentKey) {
    const id = identity(key);
    let item = nodes.get(id);
    if (!item) {
      item = graph.node(key, signal);
      nodes.set(id, item);
    }
    return item;
  }
  const accessible = (node: GraphNode) =>
    matchesScope(node.scope, context) && inEffect(node.dates, context.asOf);
  type Frame = {
    key: ContentKey;
    role: PathStep["role"];
    expand: boolean;
    step?: PathStep;
  };
  const stack: Frame[] = [{ key: goal, role: "goal", expand: true }];
  const block = (owner: ContentKey, reason: Block["reason"]) =>
    blocked.push({ owner: reference(owner), reason });

  while (stack.length) {
    signal?.throwIfAborted();
    const frame = stack.pop()!;
    const id = identity(frame.key);
    if (frame.step) {
      steps.push(frame.step);
      visiting.delete(id);
      complete.add(id);
      continue;
    }
    if (complete.has(id)) continue;
    if (visiting.has(id)) {
      block(frame.key, "cycle");
      continue;
    }
    if (nodes.size >= nodeBudget || edgesLeft <= 0) {
      block(frame.key, "budget");
      break;
    }
    const node = await get(frame.key);
    if (!node || !accessible(node)) {
      block(frame.key, node ? "scope" : "unavailable");
      continue;
    }
    if (node.unavailable) block(node, "unavailable");
    const outgoing: Relation[] = [];
    let page: number | undefined = 0;
    do {
      const result = await graph.adjacent(node, page, signal);
      edgesLeft -= Math.max(1, result.items.length);
      if (edgesLeft < 0) {
        block(node, "budget");
        break;
      }
      outgoing.push(
        ...result.items.filter(
          (edge) => identity(edge.source) === id && applies(edge, context),
        ),
      );
      page = result.next;
    } while (page !== undefined);
    if (edgesLeft < 0) break;
    const required: ContentKey[] = [];
    const groups = new Map<string, Relation[]>();
    const children: Relation[] = [];
    for (const edge of outgoing) {
      if (edge.type === "required") {
        if (edge.anyOf) {
          const options = groups.get(edge.anyOf) ?? [];
          options.push(edge);
          groups.set(edge.anyOf, options);
        } else required.push(edge.target);
      } else if (edge.type === "recommended" && nodes.size < nodeBudget) {
        const item = await get(edge.target);
        if (item && accessible(item)) recommended.set(identity(item), item);
      } else if (
        frame.expand &&
        (edge.type === "contains" ||
          (edge.type === "curriculum" && node.kind === "curriculum") ||
          (edge.type === "exam" && node.kind === "exam"))
      ) {
        children.push(edge);
      }
    }
    for (const options of groups.values()) {
      const eligible: ContentKey[] = [];
      for (const { target } of options) {
        if (nodes.size >= nodeBudget) {
          block(node, "budget");
          break;
        }
        const option = await get(target);
        if (option && accessible(option) && !option.unavailable)
          eligible.push(option);
      }
      eligible.sort(
        (a, b) =>
          Number(evidence(b).state === "supported") -
          Number(evidence(a).state === "supported"),
      );
      if (!eligible.length) block(node, "unavailable");
      else {
        if (eligible.length > 1) choices++;
        required.push(eligible[alternative % eligible.length]!);
      }
    }
    const unique = [
      ...new Map(required.map((item) => [identity(item), item])).values(),
    ];
    visiting.add(id);
    const contained: { edge: Relation; node?: GraphNode }[] = [];
    for (const edge of children) {
      if (nodes.size >= nodeBudget) {
        block(node, "budget");
        break;
      }
      contained.push({ edge, node: await get(edge.target) });
    }
    if (contained.some(({ node }) => !node)) block(node, "budget");
    const ordered = contained.sort(
      (a, b) =>
        (a.node?.order ?? a.edge.order ?? 0) -
        (b.node?.order ?? b.edge.order ?? 0),
    );
    stack.push({
      ...frame,
      step: {
        node,
        role: frame.role,
        requires: unique,
        evidence: evidence(node),
      },
    });
    for (let i = ordered.length - 1; i >= 0; i--) {
      const child = ordered[i]?.node;
      if (child && accessible(child))
        stack.push({ key: child, role: "included", expand: true });
    }
    for (let i = unique.length - 1; i >= 0; i--)
      stack.push({ key: unique[i]!, role: "required", expand: false });
  }
  if (steps.length && !steps.some(({ node }) => node.href))
    block(goal, "unavailable");
  return {
    goal,
    steps,
    recommended: [...recommended.values()],
    blocked,
    choices,
    complete: !blocked.length,
  };
}

export type Recommendation = {
  node: GraphNode;
  reason:
    | "review"
    | "relearn"
    | "required"
    | "insufficient"
    | "followup"
    | "shared"
    | "resource";
};

export async function recommendations(
  graph: GraphReader,
  path: Path,
  context: GraphContext,
  hidden: ReadonlySet<string> = new Set(),
  signal?: AbortSignal,
) {
  const result = new Map<string, Recommendation>();
  function add(node: GraphNode, reason: Recommendation["reason"]) {
    const id = identity(node);
    if (
      !hidden.has(id) &&
      !result.has(id) &&
      node.href &&
      matchesScope(node.scope, context) &&
      inEffect(node.dates, context.asOf)
    )
      result.set(id, { node, reason });
  }
  for (const step of path.steps) {
    if (step.evidence.state === "review" || step.evidence.state === "relearn")
      add(step.node, step.evidence.state);
    else if (!step.evidence.reported && step.evidence.state !== "supported") {
      if (step.role === "required") add(step.node, "required");
      else if (step.evidence.state === "insufficient")
        add(step.node, "insufficient");
    }
    if (result.size >= 20) break;
  }
  for (const node of path.recommended) {
    if (result.size >= 20) break;
    add(node, "resource");
  }
  const around = await graph.adjacent(path.goal, 0, signal);
  const goal = identity(path.goal);
  for (const edge of around.items) {
    if (result.size >= 20) break;
    if (!applies(edge, context)) continue;
    const input = identity(edge.target) === goal;
    const reason =
      edge.type === "required" && input
        ? "followup"
        : edge.type === "shared"
          ? "shared"
          : undefined;
    if (reason) {
      const node = await graph.node(input ? edge.source : edge.target, signal);
      if (node) add(node, reason);
    }
  }
  return [...result.values()];
}

export async function reconcile(
  graph: GraphReader,
  saved: { release: string; goal: ContentKey; steps: ContentKey[] },
) {
  if (saved.release === graph.release)
    return { state: "current" as const, goal: saved.goal };
  const goal = await graph.latest(saved.goal.id);
  if (!goal) return { state: "unavailable" as const };
  // A new release can change a relationship without replacing a content revision.
  return { state: "review" as const, goal: reference(goal) };
}
