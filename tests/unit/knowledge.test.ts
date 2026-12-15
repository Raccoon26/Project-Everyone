import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  identity,
  type ContentKey,
} from "../../packages/content-schema/src/model.ts";
import { publication } from "../../packages/content-schema/src/publication.ts";
import { validateRegistry } from "../../packages/content-schema/src/validation.ts";
import {
  indexGraph,
  type GraphNode,
  type Relation,
} from "../../packages/knowledge-engine/src/graph.ts";
import {
  graphRecord,
  projectGraph,
} from "../../packages/knowledge-engine/src/project.ts";
import {
  learningPath,
  reconcile,
} from "../../packages/knowledge-engine/src/path.ts";
import {
  openGraph,
  packGraph,
} from "../../packages/knowledge-engine/src/assets.ts";
import {
  validateCycles,
  validateRelations,
} from "../../packages/knowledge-engine/src/validate.ts";
import { schedulePath } from "../../packages/knowledge-engine/src/schedule.ts";
import { learningEvidence } from "../../packages/knowledge-engine/src/evidence.ts";
import {
  stamp,
  type RecordOf,
} from "../../packages/progress-engine/src/model.ts";
import {
  Progress,
  Conflict,
} from "../../packages/progress-engine/src/progress.ts";
import { memoryStore } from "../../packages/progress-engine/src/store.ts";
import {
  exportBackup,
  inspectBackup,
} from "../../packages/progress-engine/src/backup.ts";
import { textbookFixture } from "../fixtures/learning.ts";
import { knowledgeRecords } from "../fixtures/knowledge.ts";

const ref = (id: string, revision = 1): ContentKey => ({
  id: "concept:" + id,
  revision,
});
const context = { asOf: "2026-06-01" };
const node = (id: string): GraphNode => ({
  ...ref(id),
  title: id,
  kind: "concept",
  locale: "en",
  translations: {},
  scope: { kind: "international" },
  disciplines: [],
  href: "/concepts/" + id + "/revisions/1/",
});
const edge = (
  source: string,
  target: string,
  type: Relation["type"] = "required",
): Relation => ({
  source: ref(source),
  target: ref(target),
  type,
});
const hash = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

describe("knowledge graph", () => {
  it("projects reviewed exact revisions, translations, 23 disciplines and LEVEL 0–9", async () => {
    const fixture = textbookFixture(knowledgeRecords);
    const records = publication(
      validateRegistry(fixture.registry),
      fixture.release,
    ).records;
    const graph = projectGraph(
      fixture.release.id,
      records.flatMap((record) => graphRecord(record) ?? []),
    );
    expect((await graph.list("discipline")).items).toHaveLength(23);
    expect(
      (await graph.list("in:discipline:23")).items.some(
        ({ id }) => id === "concept:knowledge-field-23",
      ),
    ).toBe(true);
    for (let level = 0; level <= 9; level++)
      expect((await graph.node(ref("knowledge-level-" + level)))?.level).toBe(
        level,
      );
    const current = await graph.node(ref("counting"));
    expect(current?.kind).toBe("concept");
    expect(
      (await graph.adjacent(ref("knowledge-level-0"))).items.filter(
        ({ type }) => type === "shared",
      ),
    ).toHaveLength(2);
    expect(await graph.latest("unit:unapproved")).toBeUndefined();
  });

  it("resolves AND, distinct OR choices, recommendations and long paths in prerequisite order", async () => {
    const nodes = ["goal", "and", "a", "b", "tip", "early"].map(node);
    const graph = indexGraph("fixture", nodes, [
      edge("goal", "and"),
      edge("and", "early"),
      { ...edge("goal", "a"), anyOf: "group" },
      { ...edge("goal", "b"), anyOf: "group" },
      edge("goal", "tip", "recommended"),
    ]);
    const one = await learningPath(graph, ref("goal"), { context });
    const two = await learningPath(graph, ref("goal"), {
      context,
      alternative: 1,
    });
    expect(one.steps.map(({ node }) => node.title)).toEqual([
      "early",
      "and",
      "a",
      "goal",
    ]);
    expect(two.steps.map(({ node }) => node.title)).toEqual([
      "early",
      "and",
      "b",
      "goal",
    ]);
    expect(one.recommended.map(({ title }) => title)).toEqual(["tip"]);
    expect(one.complete && two.complete).toBe(true);
  });

  it("distinguishes territorial choices, unavailable material and traversal budget", async () => {
    const nodes: GraphNode[] = [
      node("goal"),
      { ...node("jp"), scope: { kind: "country", country: "JP" } },
      { ...node("kr"), scope: { kind: "country", country: "KR" } },
    ];
    const graph = indexGraph("fixture", nodes, [
      { ...edge("goal", "jp"), anyOf: "country" },
      { ...edge("goal", "kr"), anyOf: "country" },
    ]);
    const path = await learningPath(graph, ref("goal"), {
      context: { ...context, country: "JP" },
    });
    expect(path.steps.map(({ node }) => node.title)).toEqual(["jp", "goal"]);
    expect((await learningPath(graph, ref("goal"), { context })).complete).toBe(
      false,
    );
    expect(
      (await learningPath(graph, ref("goal"), { context, nodeBudget: 1 }))
        .blocked[0]?.reason,
    ).toBe("budget");
    expect(
      await reconcile(graph, {
        release: "old",
        goal: ref("missing"),
        steps: [],
      }),
    ).toEqual({ state: "unavailable" });
  });

  it("rejects self links, dangling revisions, duplicate edges and required cycles", () => {
    const nodes = ["a", "b", "c"].map(node);
    expect(() => validateRelations(nodes, [edge("a", "a")])).toThrow();
    expect(() =>
      validateRelations(nodes, [{ ...edge("a", "b"), target: ref("b", 2) }]),
    ).toThrow();
    expect(() =>
      validateRelations(nodes, [edge("a", "b"), edge("a", "b")]),
    ).toThrow();
    expect(() => validateCycles([edge("a", "b"), edge("b", "a")])).toThrow(
      "required",
    );
    expect(() =>
      validateCycles([edge("a", "b"), edge("b", "c"), edge("c", "a")]),
    ).toThrow("required");
    expect(() =>
      validateCycles([
        edge("a", "b"),
        edge("b", "c", "related"),
        edge("c", "a", "related"),
      ]),
    ).not.toThrow();
  });

  it("handles a deep prerequisite graph iteratively and detects cancellation", async () => {
    const nodes = Array.from({ length: 2250 }, (_, i) => node("deep-" + i));
    const edges = nodes
      .slice(1)
      .map((item, index) => edge(item.title, nodes[index]!.title));
    expect(() => validateCycles(edges)).not.toThrow();
    const graph = indexGraph("fixture", nodes, edges);
    const path = await learningPath(graph, nodes.at(-1)!, {
      context,
      nodeBudget: 2300,
      edgeBudget: 5000,
    });
    expect(path.steps).toHaveLength(2250);
    expect(path.steps[0]?.node.title).toBe("deep-0");
    const signal = AbortSignal.abort();
    await expect(
      learningPath(graph, nodes[0]!, { context, signal }),
    ).rejects.toThrow();
  });

  it("verifies a pinned manifest and lazily rejects modified shards and cross-origin paths", async () => {
    const files = new Map<string, Uint8Array>();
    const graph = indexGraph(
      "fixture",
      [node("a"), node("b")],
      [edge("a", "b")],
    );
    const packed = await packGraph(
      graph,
      "test",
      async (name, bytes) => {
        files.set(name, bytes);
      },
      hash,
    );
    vi.stubGlobal("location", new URL("http://127.0.0.1:4328"));
    const fetchAsset = vi.fn(async (url: URL) => {
      const data = files.get(url.pathname.split("/").at(-1)!);
      return new Response(data ? new Uint8Array(data) : null, {
        status: data ? 200 : 404,
      });
    });
    vi.stubGlobal("fetch", fetchAsset);
    try {
      const index = new URL("/knowledge-data/manifest.json", location.href);
      const reader = await openGraph(
        index,
        "fixture",
        "test",
        packed.manifestHash,
      );
      expect(fetchAsset).toHaveBeenCalledTimes(1);
      expect((await reader.adjacent(ref("a"))).items).toEqual([edge("a", "b")]);
      expect((await reader.latest("concept:b"))?.title).toBe("b");
      await expect(
        openGraph(
          new URL("/other/manifest.json", index),
          "fixture",
          "test",
          packed.manifestHash,
        ),
      ).rejects.toThrow();
      await expect(
        openGraph(index, "fixture", "test", "f".repeat(64)),
      ).rejects.toThrow();
      const part = files.get("part-0.json")!;
      part[0] = part[0]! ^ 1;
      const reopened = await openGraph(
        index,
        "fixture",
        "test",
        packed.manifestHash,
      );
      await expect(reopened.node(ref("a"))).rejects.toThrow();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("local pathways", () => {
  it("keeps objective scores, repeated work, reports and revision impact distinct", () => {
    const at = Date.parse("2026-06-01T12:00:00Z");
    const goal = ref("skill");
    const attempt = (
      question: number,
      status: "CORRECT" | "PARTIALLY_CORRECT",
      repeat = false,
    ): RecordOf<"attempt"> => {
      const content = { id: "question:" + question, revision: 1 };
      return {
        ...stamp({}, at + (repeat ? 10 : 0), "UTC"),
        kind: "attempt",
        id: "attempt:" + question,
        sessionId: crypto.randomUUID(),
        content,
        ordinal: 0,
        assessmentVersion: 1,
        resultId: crypto.randomUUID(),
        hint: false,
        explanationViewed: false,
        review: repeat ? { item: "review-item", mode: "same" } : undefined,
        result: {
          question: content,
          status,
          assisted: false,
          reason: "test",
          evaluator: { id: "test", version: 1 },
          score: { earned: status === "CORRECT" ? 1 : 0.5, maximum: 1 },
          concepts: [goal],
        },
      };
    };
    const records = Array.from({ length: 8 }, (_, i) => attempt(i, "CORRECT"));
    const evidence = learningEvidence(
      [...records, attempt(0, "PARTIALLY_CORRECT", true)],
      context,
      at,
      [goal],
    );
    expect(evidence(goal)).toMatchObject({
      state: "supported",
      observations: 8,
      errors: 0,
      reported: true,
    });
    expect(
      learningEvidence(
        [attempt(0, "PARTIALLY_CORRECT"), attempt(1, "PARTIALLY_CORRECT")],
        context,
        at,
      )(goal),
    ).toMatchObject({ state: "relearn", observations: 2 });
    const old: RecordOf<"reading"> = {
      ...stamp({}, at, "UTC"),
      id: "r:skill",
      kind: "reading",
      content: goal,
      sessionId: crypto.randomUUID(),
      completed: 1,
    };
    expect(learningEvidence([old], context, at)(goal).state).toBe("complete");
    expect(
      learningEvidence(
        [old],
        context,
        at,
      )({ ...ref("skill", 2), impact: "relearn" }).state,
    ).toBe("relearn");
  });

  it("preserves exact path history, rejects stale tabs and restores JSONL with tombstones", async () => {
    const storage = memoryStore();
    const primary = await Progress.open(storage);
    const second = await Progress.open(storage);
    const input = {
      context: {},
      goal: ref("a"),
      release: "sample",
      algorithm: 1,
      alternative: 0,
      steps: [ref("a")],
      reported: [],
      hidden: [],
    };
    const path = await primary.planning.pathway(input);
    await primary.planning.pathway(
      { ...input, goal: ref("a", 2), release: "sample-new" },
      path.id,
      path.revision,
    );
    await expect(
      second.planning.pathway(input, path.id, path.revision),
    ).rejects.toBeInstanceOf(Conflict);
    const history = await primary.get(path.id + ":1");
    expect(
      history?.kind === "learning-path-revision" && identity(history.goal),
    ).toBe("concept:a@1");
    const backup = await inspectBackup(new Blob([await exportBackup(primary)]));
    const restored = await Progress.open(memoryStore());
    await restored.importRows(backup.records, false);
    expect((await restored.get(path.id))?.revision).toBe(2);
    await restored.remove({ id: path.id, expected: 2 });
    await restored.importRows(backup.records, false);
    expect(await restored.get(path.id)).toBeUndefined();
    expect(await restored.get(path.id + ":1")).toBeUndefined();
  });

  it("adds ordered path tasks and preserves existing plan revisions and locks", async () => {
    const store = await Progress.open(memoryStore());
    const graph = indexGraph(
      "fixture",
      [node("goal"), node("base")],
      [edge("goal", "base")],
    );
    const path = await learningPath(graph, ref("goal"), { context });
    const calendar = {
      start: "2026-06-01",
      target: "2026-07-01",
      weekday: Array(7).fill(30) as number[],
      exceptions: [],
      dailyMaximum: 30,
      weeklyMaximum: 210,
      rest: 0,
      window: "any",
    } as const;
    const output = schedulePath(
      path,
      { ...calendar, exceptions: [] },
      calendar.start,
      25,
    );
    expect(
      output.tasks.map(({ source, scheduled }) => [source, scheduled]),
    ).toEqual([
      ["concept:base@1", "2026-06-01"],
      ["concept:goal@1", "2026-06-02"],
    ]);
    const input = {
      context: {},
      goal: ref("goal"),
      release: "fixture",
      algorithm: 1,
      alternative: 0,
      steps: path.steps.map(({ node }) => ({
        id: node.id,
        revision: node.revision,
      })),
      reported: [],
      hidden: [],
    };
    const settings = {
      title: "Fixture plan",
      context: {},
      goalType: "concept" as const,
      currentLevel: 0,
      targetLevel: 9,
      importance: 2,
      calendar: { ...calendar, exceptions: [] },
      diagnostics: [],
    };
    const saved = await store.planning.pathway(input, undefined, 0, {
      settings,
      tasks: [{ ...output.tasks[0]!, locked: true }],
    });
    const plan = await store.get(saved.plan!);
    expect(plan?.kind).toBe("study-plan");
    await store.planning.pathway(input, saved.id, saved.revision, {
      target: { id: saved.plan!, revision: 1 },
      settings,
      tasks: output.tasks,
    });
    const items = (await store.planning.tasks(saved.plan!)).records;
    expect(items).toHaveLength(2);
    expect(
      items.some(
        (row) =>
          row.kind === "study-task" &&
          row.locked &&
          row.scheduled === "2026-06-01",
      ),
    ).toBe(true);
  });
});
