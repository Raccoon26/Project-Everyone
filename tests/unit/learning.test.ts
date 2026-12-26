import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { textbookFixture, testSignals } from "../fixtures/learning.ts";
import { validateRegistry } from "../../packages/content-schema/src/validation.ts";
import {
  activateRelease,
  inspectActiveSnapshot,
  readSnapshotShard,
  stageRelease,
} from "../../packages/content-schema/src/snapshot.ts";
import {
  conceptUrl,
  lessonUrl,
  openLearningCatalog,
  textbookUrl,
  type LearningCatalog,
} from "../../packages/learning-engine/src/catalog.ts";
import {
  courseOutline,
  resolveLesson,
} from "../../packages/learning-engine/src/lesson.ts";
import {
  renderBlocks,
  renderFeedbackStep,
  safeReference,
} from "../../packages/learning-engine/src/blocks.ts";

const fixture = textbookFixture();
const options = {
  translations: [...testSignals],
  replacements: fixture.registry.replacements,
};
const key = (id: string, revision = 1) => ({ id, revision });
const route = (
  unit = key("unit:counting", 2),
  course = key("course:reader-math"),
  historical = false,
) => ({ type: "unit" as const, course, target: unit, historical });
const date = "2026-12-14";
let store: string;
let catalog: LearningCatalog;

beforeAll(async () => {
  store = await mkdtemp(join(tmpdir(), "everyone-reader-unit-"));
  const registry = validateRegistry(fixture.registry);
  await stageRelease(store, registry, fixture.release);
  await activateRelease(store, fixture.release.id, registry, "test");
  catalog = await openLearningCatalog(store, { channel: "test" }, options);
});
afterAll(async () => {
  if (store) await rm(store, { recursive: true, force: true, maxRetries: 3 });
});

async function ready(target = route(), asOf = date) {
  const view = await resolveLesson(catalog, target, asOf);
  if (view.state !== "ready") throw new Error("Expected a readable lesson");
  return view;
}

describe("reading from verified release shards", () => {
  it("generates hierarchical course paths and leaves IDs unchanged across shared contexts", async () => {
    const course = catalog.info(key("course:reader-math"))!;
    const tree = courseOutline(catalog, course);
    expect(tree.roots.map((unit) => unit.id)).toEqual(["unit:patterns"]);
    expect(tree.children.get("unit:patterns@1")?.[0]?.id).toBe("unit:rows");
    expect(tree.children.get("unit:rows@1")?.[0]?.revision).toBe(2);
    expect(textbookUrl(course)).toBe("/courses/reader-math/textbook/");
    expect(lessonUrl(course, key("unit:counting", 2))).toBe(
      "/courses/reader-math/units/counting/",
    );
    expect((await ready()).previous?.href).toBe(
      "/courses/reader-math/units/rows/",
    );
    expect((await ready(route(key("unit:rows")))).next?.href).toBe(
      "/courses/reader-math/units/counting/",
    );
    const shared = await ready(route(undefined, key("course:reader-proof")));
    expect(shared.base.id).toBe("unit:counting");
    expect(shared.previous?.href).toBe(
      "/courses/reader-proof/units/finite-correspondence/",
    );
    expect(shared.related[0]?.href).toBe("/concepts/counting/");
    expect(conceptUrl(key("concept:counting", 3), true)).toBe(
      "/concepts/counting/revisions/3/",
    );
  });

  it("reads precise old content, requested prerequisites, and all registered explanation levels", async () => {
    const view = await ready();
    expect(view.base).toMatchObject({
      id: "unit:counting",
      revision: 2,
      relearn: true,
    });
    expect(view.level).toBe(1);
    expect(
      view.displayItems.flatMap((entry) => (entry.level ? [entry.level] : [])),
    ).toEqual(["easy", "standard", "expert"]);
    expect(view.objectives[0]?.text).toMatch(/group and the objects/);
    expect(view.prerequisites[0]).toMatchObject({
      target: key("concept:position"),
      reasons: expect.stringContaining("twice"),
    });
    expect(
      view.displayItems
        .filter((entry) => entry.kind === "answerExplanation")
        .map(({ title, role }) => [title, role]),
    ).toEqual([
      ["Worked solution", undefined],
      ["Count in one pass", "alternativeSolution"],
    ]);
    const old = await ready(route(key("unit:counting"), undefined, true));
    expect(old.latest).toBe(2);
    expect(JSON.stringify(old.displayItems)).toContain(
      "Look at each arrangement.",
    );
    expect(JSON.stringify(old.displayItems)).not.toContain(
      "preserves the total.",
    );
    expect(
      (await resolveLesson(catalog, route(key("unit:counting")), date)).state,
    ).toBe("unavailable");
  });

  it("uses exact translations and explicit segment relationships for parallel reading", async () => {
    const standard = (await ready()).displayItems.find(
      (item) => item.level === "standard",
    )!;
    expect(standard.views).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          tag: "ko",
          state: "translated",
          available: true,
          key: key("translation:count-standard-ko"),
        }),
        expect.objectContaining({ tag: "ar", state: "translated", dir: "rtl" }),
        { tag: "ja", state: "stale-translation", available: false },
        { tag: "fr", state: "withdrawn", available: false },
        { tag: "mi", state: "review-pending", available: false },
      ]),
    );
    expect(standard.parallel.original).toEqual({
      record: key("explanation:count-standard", 2),
      segment: "grouping",
    });
    expect(
      standard.parallel.equivalents.map((item) => item.locale).sort(),
    ).toEqual(["ar", "ko"]);
    expect(JSON.stringify(standard)).not.toContain("古い改訂");
    const old = await ready(route(key("unit:counting"), undefined, true));
    expect(
      old.displayItems[0]?.views.find((item) => item.tag === "ja")?.state,
    ).toBe("translated");
  });

  it("automatically indexes all 22 registered disciplines and a new discipline, with bounded per-view shard reads", async () => {
    expect(
      new Set(catalog.courses.map((course) => course.subject?.id)).size,
    ).toBe(23);
    expect(catalog.courses.length).toBe(24);
    const view = await ready(
      route(key("unit:classifying"), key("course:reader-new-field")),
    );
    expect(view.subjects.map((row) => row.id)).toContain("discipline:23");
    expect(fixture.sourceLength).toBeGreaterThan(30_000);
    expect(view.displayItems[0]?.views[0]).toMatchObject({
      body: {
        toc: expect.arrayContaining([
          expect.objectContaining({ title: "Reading sample 64" }),
        ]),
      },
    });
    expect(view.stats.shards).toBeLessThan(catalog.manifest.files.length);
  });

  it("retains public attribution and suppresses high-risk content before and after expiry", async () => {
    const regional = route(
      key("unit:reading-dates"),
      key("course:reader-region"),
    );
    const earlier = (await ready(regional, "2026-03-01")).displayItems[0]!;
    const expired = (await ready(regional)).displayItems[0]!;
    expect(earlier).toMatchObject({
      hidden: true,
      region: {
        applicability: "effective",
        scope: { country: "JP", subdivision: "JP-13" },
      },
    });
    expect(expired).toMatchObject({
      hidden: true,
      region: {
        applicability: "expired",
        review: "review-due",
        content: undefined,
      },
    });
    expect(JSON.stringify(expired)).not.toContain(
      "HIGH_RISK_SYNTHETIC_BODY_SHALL_NOT_RENDER",
    );
    expect((await ready()).base.sources[0]).toMatchObject({
      license: expect.any(String),
      attribution: expect.any(String),
    });
  });

  it("reports unknown IDs, missing revisions, unpublished records and withdrawal without returning a body", async () => {
    for (const target of [
      route(key("unit:unknown")),
      route(key("unit:counting", 999), undefined, true),
      route(key("unit:unapproved")),
      route(undefined, key("course:unknown")),
      route(key("question:counting-followup")),
    ])
      expect(await resolveLesson(catalog, target, date)).toEqual({
        state: "unavailable",
      });
    expect(
      await resolveLesson(catalog, route(key("unit:withdrawn-proof")), date),
    ).toEqual({ state: "withdrawn", replacement: key("unit:counting", 2) });
    expect(catalog.info(key("unit:withdrawn-proof"))).toBeUndefined();
    expect(
      await catalog.reading().record(key("unit:unapproved")),
    ).toBeUndefined();
    await expect(
      openLearningCatalog(store, { channel: "public", authorize: () => true }),
    ).rejects.toThrow();
  });

  it("rejects unsafe paths and detects missing, changed, and corrupt snapshot data", async () => {
    const snapshot = (await inspectActiveSnapshot(store, "test"))!;
    const descriptor = snapshot.manifest.files.find(
      ({ kind }) => kind === "unit",
    )!;
    const filename = join(snapshot.directory, descriptor.path);
    const original = await readFile(filename);
    await expect(
      readSnapshotShard(snapshot.directory, {
        ...descriptor,
        path: "../outside.json",
      }),
    ).rejects.toThrow();
    try {
      await rm(filename);
      await expect(
        openLearningCatalog(store, { channel: "test" }),
      ).rejects.toThrow();
      await writeFile(filename, Buffer.alloc(original.length, 32));
      await expect(
        openLearningCatalog(store, { channel: "test" }),
      ).rejects.toThrow();
      const affected = fixture.registry.records.find(
        ({ kind, id }) =>
          kind === "unit" &&
          catalog.info(key(id))?.path.path === descriptor.path,
      )!;
      await expect(
        catalog.reading().record(key(affected.id)),
      ).rejects.toThrow();
    } finally {
      await writeFile(filename, original);
    }
    const manifest = join(snapshot.directory, "manifest.json");
    const json = await readFile(manifest);
    try {
      await writeFile(manifest, "{}");
      await expect(
        openLearningCatalog(store, { channel: "test" }),
      ).rejects.toThrow();
    } finally {
      await writeFile(manifest, json);
    }
  });

  it("rejects a missing content reference and invalid material kinds at registry validation", () => {
    const invalid = textbookFixture();
    invalid.unit.links.push({ role: "material", target: key("unit:missing") });
    expect(() => validateRegistry(invalid.registry)).toThrow();
    invalid.unit.links.pop();
    invalid.unit.links.push({
      role: "material",
      target: key("question:counting-followup"),
    });
    expect(() => validateRegistry(invalid.registry)).toThrow();
  });
});

describe("allowed learning blocks", () => {
  it("renders lists, tables, math source, emphasis, and deterministic heading fragments", () => {
    const input = [
      "# Topic",
      "# Topic",
      "[section](#topic)",
      "1. Inspect\n2. Compare",
      "| Item | Count |\n| --- | --- |\n| A | 2 |",
      "**emphasis**",
      "```math\na+b\n```",
    ].join("\n\n");
    const parsed = renderBlocks(input, "markdown", "sample");
    expect(parsed.toc.map((entry) => entry.id)).toEqual([
      "sample-topic",
      "sample-topic-2",
    ]);
    expect(parsed.blocks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "element", tag: "ol" }),
        expect.objectContaining({ type: "table" }),
        expect.objectContaining({ type: "formula", value: "a+b" }),
        expect.objectContaining({
          type: "element",
          tag: "p",
          nodes: [expect.objectContaining({ url: "#sample-topic" })],
        }),
      ]),
    );
  });

  it("keeps arbitrary HTML and executable-looking code as literal data, and strips automatic media requests", () => {
    const input = [
      '<iframe title="Example"></iframe>',
      '<script type="text/plain">Review specimen</script>',
      "![Diagram alternative](https://example.invalid/image.png)",
      "[blocked](file:///reader-notes)",
      "[safe](https://example.invalid/reference)",
    ].join("\n\n");
    const { blocks } = renderBlocks(input, "markdown", "sample");
    expect(blocks[0]).toMatchObject({
      type: "unsupported",
      literal: expect.stringContaining("iframe"),
    });
    expect(blocks[1]).toMatchObject({
      type: "unsupported",
      literal: expect.stringContaining("script"),
    });
    expect(JSON.stringify(blocks)).not.toContain("image.png");
    expect(JSON.stringify(blocks)).not.toContain("file://");
    expect(JSON.stringify(blocks)).toContain(
      "https://example.invalid/reference",
    );
    expect(safeReference("https://person@example.invalid")).toBeUndefined();
    expect(safeReference("javascript:")).toBeUndefined();
    expect(safeReference("data:text/plain,fixture")).toBeUndefined();
  });
});

it("keeps paired numeric ranges visible alongside Markdown and code", () => {
  for (const line of ["0~1권, 2~4권", "１~２冊、３~４冊", "3~5 and 8~12"]) {
    const [paragraph] = renderFeedbackStep(line, "range");
    if (paragraph?.type !== "element") throw new Error("Expected paragraph");
    expect(
      paragraph.nodes
        .map((node) => {
          if (node.type !== "text")
            throw new Error("Unexpected markup in range");
          return node.value;
        })
        .join(""),
    ).toBe(line);
  }
  const mixed = renderBlocks(
    "Title\r\n\r\n3~5, 8~9, ~~2~~, ~old~, `0~1,2~4`, `math:0~1,2~4`",
    "markdown",
    "mixed",
  );
  const paragraph = mixed.blocks[1];
  if (paragraph?.type !== "element") throw new Error("Expected paragraph");
  expect(
    paragraph.nodes.filter((n) => n.type === "element" && n.tag === "del"),
  ).toHaveLength(2);
  expect(paragraph.nodes).toContainEqual({
    type: "element",
    tag: "code",
    nodes: [{ type: "text", value: "0~1,2~4" }],
  });
  expect(paragraph.nodes).toContainEqual({
    type: "formula",
    inline: true,
    value: "0~1,2~4",
  });
});

it("preserves a leading arithmetic sign in a feedback step without rewriting actual lists", () => {
  for (const sign of ["+", "-"]) {
    const value = sign + " は計算の記号です。";
    expect(renderFeedbackStep(value, "test-step")).toEqual(
      renderBlocks(value, "text", "test-step").blocks,
    );
  }
  const list = "+ first\n+ second";
  expect(renderFeedbackStep(list, "test-step")).toEqual(
    renderBlocks(list, "markdown", "test-step").blocks,
  );
});
