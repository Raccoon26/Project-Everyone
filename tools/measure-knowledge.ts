import { createHash } from "node:crypto";
import { identity } from "../packages/content-schema/src/model.ts";
import {
  indexGraph,
  type GraphNode,
  type Relation,
} from "../packages/knowledge-engine/src/graph.ts";
import {
  validateCycles,
  validateRelations,
} from "../packages/knowledge-engine/src/validate.ts";
import { packGraph } from "../packages/knowledge-engine/src/assets.ts";
import {
  learningPath,
  recommendations,
} from "../packages/knowledge-engine/src/path.ts";
import { learningEvidence } from "../packages/knowledge-engine/src/evidence.ts";

const count = Number(process.argv[2] ?? 1000);
if (![1000, 10000, 100000, 1000000].includes(count))
  throw new Error("Choose 1000, 10000, 100000 or 1000000 synthetic nodes");
const context = { asOf: "2026-06-01" };
const timings: Record<string, number> = {};
function stage<T>(name: string, fn: () => T) {
  const start = performance.now(),
    value = fn();
  timings[name] = performance.now() - start;
  return value;
}
async function time<T>(name: string, fn: () => Promise<T>) {
  const start = performance.now(),
    value = await fn();
  timings[name] = performance.now() - start;
  return value;
}
const { nodes, edges } = stage("generate", () => {
  const nodes: GraphNode[] = [];
  const edges: Relation[] = [];
  let state = 0x6d2b79f5;
  const random = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return state >>> 0;
  };
  for (let index = 0; index < count; index++) {
    const id = "concept:synthetic-" + index;
    nodes.push({
      id,
      revision: 1,
      title: "Synthetic " + index,
      kind: "concept",
      locale: "en",
      translations: {},
      disciplines: [],
      scope: { kind: "international" },
      level: index % 10,
      href: "/concepts/synthetic-" + index + "/revisions/1/",
    });
  }
  for (let index = 0; index < count; index++) {
    const source = nodes[index]!;
    edges.push({
      source: { id: source.id, revision: 1 },
      target: {
        id: nodes[(index + (index % 64 ? count - 1 : 1)) % count]!.id,
        revision: 1,
      },
      type: index % 64 ? "required" : "recommended",
    });
    const unique = new Set([index]);
    for (let offset = 0; offset < 4; offset++) {
      let selected = random() % count;
      while (unique.has(selected)) selected = (selected + 1) % count;
      unique.add(selected);
      edges.push({
        source: { id: source.id, revision: 1 },
        target: { id: nodes[selected]!.id, revision: 1 },
        type: offset === 0 ? "application" : "related",
      });
    }
  }
  return { nodes, edges };
});
stage("validateRelationships", () => validateRelations(nodes, edges));
stage("validateCycles", () => validateCycles(edges));
const graph = stage("buildIndex", () =>
  indexGraph("synthetic-scale", nodes, edges),
);
const packed = process.argv.includes("--browser")
  ? new Map<string, Uint8Array>()
  : undefined;
const assets = await time("pack", () =>
  packGraph(
    graph,
    "test",
    async (name, data) => {
      packed?.set(name, data);
    },
    (bytes) => createHash("sha256").update(bytes).digest("hex"),
  ),
);
const goal = nodes[63]!;
const around = await time("lookUpNeighbors", () => graph.adjacent(goal));
const direct = stage("directPrerequisites", () =>
  around.items.filter(
    (edge) =>
      edge.type === "required" && identity(edge.source) === identity(goal),
  ),
);
const predecessor = nodes[62]!;
const followUp = await time("followUp", async () =>
  (await graph.adjacent(predecessor)).items.filter(
    (edge) =>
      edge.type === "required" &&
      identity(edge.target) === identity(predecessor),
  ),
);
const path = await time("indirectPrerequisitesAndPath", () =>
  learningPath(graph, goal, { context }),
);
const gaps = stage("learningGaps", () => {
  const evidence = learningEvidence([], context, Date.now());
  return path.steps.map(({ node }) => evidence(node));
});
const recommended = await time("recommend", () =>
  recommendations(graph, path, context),
);
const runtime = {
  rss: process.memoryUsage.rss(),
  maxRssKiB: process.resourceUsage().maxRSS,
};
const browser = packed
  ? await (
      await import("./measure-knowledge-browser.ts")
    ).measureKnowledgeBrowser(packed, assets.manifestHash)
  : undefined;
console.log(
  JSON.stringify({
    count,
    relations: edges.length,
    seed: "6d2b79f5",
    assetFiles: assets.files,
    bytes: assets.bytes,
    largestShard: assets.largest,
    pathNodes: path.steps.length,
    pathComplete: path.complete,
    direct: direct.length,
    followUp: followUp.length,
    evidenceRows: gaps.length,
    recommendations: recommended.length,
    milliseconds: Object.fromEntries(
      Object.entries(timings).map(([key, ms]) => [key, +ms.toFixed(2)]),
    ),
    ...runtime,
    browser,
    platform: process.platform,
  }),
);
