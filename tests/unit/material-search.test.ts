import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildBank } from "../../packages/assessment-engine/src/bank.ts";
import { gradingProjection } from "../../packages/assessment-engine/src/grading/projection.ts";
import { publication } from "../../packages/content-schema/src/publication.ts";
import {
  stageRelease,
  activateRelease,
} from "../../packages/content-schema/src/snapshot.ts";
import { validateRegistry } from "../../packages/content-schema/src/validation.ts";
import { sha256 } from "../../packages/content-schema/src/canonical.ts";
import { buildReviewSearch } from "../../tools/build-search.ts";
import {
  addRevision,
  record,
  ref,
  reviewed,
  testRelease,
} from "../fixtures/content-engine.ts";
import {
  openSearchBuild,
  publishSearch,
  updateSearch,
  verifySearch,
} from "../../packages/content-schema/src/search/build.ts";
import {
  assetRoot,
  location as searchLocation,
  type SearchInput,
} from "../../packages/content-schema/src/search/model.ts";
import {
  PackedReader,
  packedRoot,
} from "../../packages/content-schema/src/packed-assets.ts";
import { activatePacked, stagePacked } from "../../tools/packed-release.ts";
import {
  queryFrom,
  readCatalog,
  search,
  searchCache,
} from "../../packages/content-schema/src/search/query.ts";

const scratch: string[] = [];
async function directory() {
  const dir = await mkdtemp(join(tmpdir(), "material-search-test-"));
  scratch.push(dir);
  return dir;
}
afterEach(async () => {
  for (const dir of scratch.splice(0))
    await rm(dir, { recursive: true, force: true });
});
const row = (i: number, props: Partial<SearchInput> = {}): SearchInput => ({
  id: "question:fixture-" + i,
  revision: 1,
  kind: "question",
  status: "published",
  title: "Evidence chapter " + String(i).padStart(3, "0"),
  locale: "en",
  body: "Chronology, source and interpretation",
  href: "/practice/?item=question%3Afixture-" + i,
  filters: {
    discipline: ["discipline:22"],
    unit: ["unit:source"],
    difficulty: ["standard"],
    type: ["proof"],
    country: ["NZ"],
    region: ["NZ-WGN"],
    curriculum: ["curriculum:source@2"],
    level: ["9"],
  },
  ...props,
});
const query = (params: Record<string, string>) =>
  queryFrom(new URLSearchParams(params));
async function fixture(paths: (readonly [string, SearchInput[]])[]) {
  const path = await directory();
  const builder = await openSearchBuild(path, "search-fixture", "test");
  for (const [partition, rows] of paths) await builder.append(partition, rows);
  const built = await builder.finish();
  const fetched: string[] = [];
  const load = searchCache(async (pathName) => {
    fetched.push(pathName);
    return new Uint8Array(
      await readFile(join(path, pathName.slice(assetRoot.length))),
    );
  });
  const manifest = await readCatalog(built.pointer, load, "test");
  return { path, built, fetched, load, manifest };
}

describe("release search", () => {
  it("republishes an exact question and model answer together, preserves withdrawal and rejects rollback", async () => {
    const store = await directory();
    const output = await directory();
    const packed = await directory();
    const feedback = record(
      "answer-explanation:dev23-release",
      "answerExplanation",
      {
        body: "First synthetic explanation",
        feedback: {
          answer: "2",
          keyIdea: "Compare values",
          steps: ["Read the value"],
        },
      },
    );
    const answer = record(
      "answer:dev23-release",
      "answer",
      { response: "2" },
      { links: [ref("explanation", feedback)] },
    );
    const grading = record(
      "grading-contract:dev23-release",
      "gradingContract",
      {
        engine: "numeric-tolerance",
        policy: {
          version: 1,
          maximum: 1,
          rule: { kind: "numeric", decimal: "dot" },
          effectiveOn: "2026-01-01",
          reveal: "study",
        },
      },
    );
    const question = record(
      "question:dev23-release",
      "question",
      {
        prompt: "Synthetic alpha value",
        type: "numeric",
        practice: { level: 1, difficulty: "standard" },
      },
      { links: [ref("answer", answer), ref("grading", grading)] },
    );
    const initial = validateRegistry(
      reviewed([feedback, answer, grading, question]),
    );
    async function publish(
      registry: typeof initial,
      release:
        typeof testRelease | { id: string; asOf: string; channel: "test" },
    ) {
      await stageRelease(store, registry, release);
      await activateRelease(store, release.id, registry, "test");
      const records = publication(registry, release).records;
      const bank = buildBank(records, release.asOf);
      for (const item of bank.fixed) {
        const bytes = Buffer.from(JSON.stringify(item.prompts));
        item.row.fragment = {
          path: "/question-bank/items/synthetic/",
          sha256: sha256(bytes),
          bytes: bytes.length,
        };
      }
      const views = gradingProjection(records, bank.fixed, release.asOf);
      await buildReviewSearch({
        root: output,
        store,
        policy: { channel: "test" },
        replacements: registry.replacements,
        fixed: bank.fixed,
        rules: bank.rules,
      });
      const pointer = JSON.parse(
        await readFile(join(output, "search-data", "catalog.json"), "utf8"),
      );
      const read = searchCache(
        async (path) => new Uint8Array(await readFile(join(output, path))),
      );
      const manifest = await readCatalog(pointer, read, "test");
      const paths = new Set([
        assetRoot + "catalog.json",
        searchLocation(pointer.manifest),
      ]);
      for (const segment of manifest.segments)
        for (const item of [
          ...segment.documents,
          ...Object.values(segment.buckets),
        ])
          paths.add(searchLocation(item));
      const assets = await Promise.all(
        [...paths].map(async (path) => ({
          path,
          bytes: await readFile(join(output, path)),
        })),
      );
      const prompt = Buffer.from(JSON.stringify(bank.fixed[0]?.prompts));
      assets.push({ path: "/question-bank/items/synthetic/", bytes: prompt });
      assets.push({
        path: "/grading-bank/models/1.json",
        bytes: Buffer.from(JSON.stringify(views[0]?.bundle)),
      });
      const candidate = await stagePacked(packed, release.id, assets);
      return { views, pointer, manifest, read, candidate, prompt };
    }
    const first = await publish(initial, testRelease);
    await activatePacked(packed, first.candidate);
    const packedReader = () =>
      new PackedReader(
        async (path) =>
          new Uint8Array(
            await readFile(join(packed, path.slice(packedRoot.length))),
          ),
      );
    const original = packedReader();
    expect(
      new TextDecoder().decode(
        await original.get("/question-bank/items/synthetic/", 512 * 1024),
      ),
    ).toContain("Synthetic alpha value");
    expect(
      (
        await search(
          [first.manifest],
          query({ sq: "alpha", "s-kind": "question" }),
          first.read,
        )
      ).results[0],
    ).toMatchObject({ id: question.id, revision: 1 });
    expect(first.views[0]?.bundle.answer.revision).toBe(1);
    const nextFeedback = addRevision(feedback, {
      data: {
        body: "Updated synthetic explanation",
        feedback: {
          answer: "3",
          keyIdea: "Read updated values",
          steps: ["Read the new value"],
        },
      },
    });
    const nextAnswer = addRevision(answer, {
      data: { response: "3" },
      links: [ref("explanation", nextFeedback)],
    });
    const nextQuestion = addRevision(question, {
      data: { ...question.data, prompt: "Synthetic beta value" },
      links: [ref("answer", nextAnswer), ref("grading", grading)],
    });
    const next = reviewed([
      feedback,
      answer,
      grading,
      question,
      nextFeedback,
      nextAnswer,
      nextQuestion,
    ]);
    next.records.find(
      (entry) => entry.id === question.id && entry.revision === 1,
    )!.state = "WITHDRAWN";
    next.tombstones.push({
      id: question.id,
      revision: 1,
      on: "2026-02-01",
      reason: "retired",
    });
    next.replacements.push({
      from: { id: question.id, revision: 1 },
      to: { id: question.id, revision: 2 },
      on: "2026-02-01",
    });
    const second = await publish(validateRegistry(next), {
      ...testRelease,
      id: "dev23-next",
    });
    await activatePacked(packed, second.candidate, [sha256(first.prompt)]);
    const current = packedReader();
    const packedRead = searchCache((path, count) => current.get(path, count));
    const packedPointer = JSON.parse(
      new TextDecoder().decode(
        await current.get(assetRoot + "catalog.json", 8192),
      ),
    );
    const packedManifest = await readCatalog(packedPointer, packedRead, "test");
    expect(
      (
        await search(
          [packedManifest],
          query({ sq: "beta", "s-kind": "question" }),
          packedRead,
        )
      ).results[0],
    ).toMatchObject({ id: question.id, revision: 2 });
    expect(
      new TextDecoder().decode(
        await current.get("/question-bank/items/synthetic/", 512 * 1024),
      ),
    ).toContain("Synthetic beta value");
    await expect(activatePacked(packed, first.candidate)).rejects.toThrow(
      /withdrawn/u,
    );
    expect(
      (
        await search(
          [second.manifest],
          query({ sq: "beta", "s-kind": "question" }),
          second.read,
        )
      ).results[0],
    ).toMatchObject({ id: question.id, revision: 2 });
    expect(second.views[0]?.bundle.answer).toEqual({
      id: answer.id,
      revision: 2,
    });
    expect(second.views[0]?.bundle.model.response).toBe("3");
    const retired = await search(
      [second.manifest],
      query({ "s-status": "withdrawn" }),
      second.read,
    );
    expect(retired.results[0]).toMatchObject({
      id: question.id,
      revision: 1,
      status: "withdrawn",
      replacementKey: question.id + "@2",
    });
    expect(JSON.stringify(retired.results)).not.toContain(
      "Synthetic alpha value",
    );
    await expect(
      publishSearch(join(output, "search-data"), first.pointer, "test"),
    ).rejects.toThrow(/withdrawal/);
    await expect(
      activateRelease(store, testRelease.id, initial, "test"),
    ).rejects.toThrow(/withdrawn/);
  });
  it("intersects posting facets and paginates in stable order without loading other disciplines", async () => {
    const { manifest, load, fetched } = await fixture([
      ["en.question.22", Array.from({ length: 55 }, (_, i) => row(i))],
      [
        "en.question.23",
        [row(77, { filters: { discipline: ["discipline:future"] } })],
      ],
    ]);
    const params = {
      sq: "CHRONOLOGY",
      "s-discipline": "discipline:22",
      "s-unit": "unit:source",
      "s-difficulty": "standard",
      "s-type": "proof",
      "s-level": "9",
      "s-country": "NZ",
      "s-region": "NZ-WGN",
      "s-curriculum": "curriculum:source@2",
      "s-revision": "1",
      "s-status": "published",
      "s-language": "en",
    };
    const pages = [];
    for (let i = 1; i <= 3; i++) {
      const found = await search(
        [manifest],
        query({ ...params, sp: String(i) }),
        load,
      );
      expect(found.count).toBe(55);
      pages.push(...found.results.map((result) => result.id));
    }
    expect(pages).toEqual(
      Array.from({ length: 55 }, (_, i) => "question:fixture-" + i),
    );
    expect(fetched).not.toContain(
      assetRoot + manifest.segments[1]!.documents[0]!.sha256 + ".json",
    );
    expect(fetched).toHaveLength(new Set(fetched).size);
    expect(
      (await search([manifest], query({ ...params, so: "desc" }), load))
        .results[0]?.id,
    ).toBe("question:fixture-54");
    expect(
      (
        await search(
          [manifest],
          query({ ...params, "s-curriculum": "curriculum:source@1" }),
          load,
        )
      ).count,
    ).toBe(0);
  });

  it("uses original scripts, kana folding, Korean whitespace and independently indexed translations", async () => {
    const { manifest, load } = await fixture([
      ["en.question", [row(1, { title: "Ｆｕｌｌｗｉｄｔｈ history" })]],
      [
        "ja.question",
        [
          row(1, {
            locale: "ja",
            title: "カタカナ・日本史",
            translation: { id: "translation:example-ja", revision: 2 },
          }),
        ],
      ],
      ["ko.question", [row(2, { locale: "ko", title: "한국 근대사" })]],
      [
        "zh-hans.question",
        [row(3, { locale: "zh-Hans", title: "经济学 历史" })],
      ],
      [
        "zh-hant.question",
        [row(4, { locale: "zh-Hant", title: "經濟學 歷史" })],
      ],
    ]);
    for (const [text, locale] of [
      ["FULLWIDTH", "en"],
      ["かたかな", "ja"],
      ["한국근대사", "ko"],
      ["经济", "zh-Hans"],
      ["經濟", "zh-Hant"],
      ["史", "ko"],
    ]) {
      const result = await search([manifest], query({ sq: text! }), load);
      if (locale !== "ko" || text !== "史")
        expect(result.results[0]?.locale).toBe(locale);
      else
        expect(result.results.map((item) => item.locale)).not.toContain("ko");
    }
    const translated = await search([manifest], query({ sq: "日本史" }), load);
    expect(translated.results[0]).toMatchObject({
      id: "question:fixture-1",
      revision: 1,
      translation: { id: "translation:example-ja", revision: 2 },
    });
  });

  it("agrees on partial updates, verifies bytes before switching the pointer, and blocks withdrawal rollback", async () => {
    const { path, built } = await fixture([
      ["en.a", [row(1)]],
      ["en.b", [row(2)]],
    ]);
    await publishSearch(path, built.pointer, "test");
    const original = await readFile(join(path, "catalog.json"), "utf8");
    const change = await updateSearch(
      path,
      built.pointer,
      "next",
      "test",
      new Map([["en.a", [row(1, { revision: 2, title: "New record" })]]]),
    );
    expect(change.manifest.segments[1]).toEqual(built.manifest.segments[1]);
    const broken = change.manifest.segments[0]!.documents[0]!;
    const bytes = await readFile(join(path, broken.sha256 + ".json"));
    await writeFile(join(path, broken.sha256 + ".json"), "{}");
    await expect(publishSearch(path, change.pointer, "test")).rejects.toThrow(
      "integrity",
    );
    expect(await readFile(join(path, "catalog.json"), "utf8")).toBe(original);
    await writeFile(join(path, broken.sha256 + ".json"), bytes);
    await publishSearch(path, change.pointer, "test");
    await publishSearch(path, built.pointer, "test");
    const retired = await updateSearch(
      path,
      built.pointer,
      "retired",
      "test",
      new Map([
        [
          "en.a",
          [
            row(1, {
              title: "question:fixture-1",
              status: "withdrawn",
              body: undefined,
              replacement: "/practice/?item=question%3Afixture-2",
              replacementKey: "question:fixture-2@1",
            }),
          ],
        ],
      ]),
    );
    await publishSearch(path, retired.pointer, "test");
    await expect(publishSearch(path, built.pointer, "test")).rejects.toThrow(
      "withdrawal",
    );
    await expect(verifySearch(path, retired.pointer, "public")).rejects.toThrow(
      "channel",
    );
  });

  it("rejects duplicate identities, wrong revisions, invalid locale, missing replacements and foreign bytes", async () => {
    const path = await directory();
    const build = await openSearchBuild(path, "rejected", "test");
    await expect(build.append("duplicates", [row(1), row(1)])).rejects.toThrow(
      "Duplicate",
    );
    const later = await openSearchBuild(path, "later", "test");
    await expect(
      later.append("wrong", [
        row(1, { revision: 0, locale: "EN", href: "//external.invalid/" }),
      ]),
    ).rejects.toThrow();
    const replacement = await openSearchBuild(path, "missing", "test");
    await replacement.append("withdrawn", [
      row(2, {
        status: "withdrawn",
        body: undefined,
        replacement: "/practice/",
        replacementKey: "question:missing@2",
      }),
    ]);
    await expect(replacement.finish()).rejects.toThrow("Replacement");
    const { built, load } = await fixture([["first", [row(1)]]]);
    await expect(
      readCatalog({ ...built.pointer, release: "other" }, load, "test"),
    ).rejects.toThrow("release mismatch");
    const bad = searchCache(async (_path, count) => new Uint8Array(count));
    await expect(readCatalog(built.pointer, bad, "test")).rejects.toThrow(
      "checksum",
    );
  });

  it("reports missing shards only for the explicitly partial search mode", async () => {
    const { manifest, load } = await fixture([
      ["a", [row(1)]],
      ["b", [row(2)]],
    ]);
    const blocked = manifest.segments[1]!.documents[0]!.sha256;
    const subset: typeof load = (file) =>
      file.sha256 === blocked
        ? Promise.reject(new Error("Offline shard missing"))
        : load(file);
    await expect(
      search([manifest], query({ sq: "evidence" }), subset),
    ).rejects.toThrow("missing");
    const partial = await search(
      [manifest],
      query({ sq: "evidence" }),
      subset,
      { tolerateMissing: true },
    );
    expect(partial.missing).toBe(1);
    expect(partial.results.map((item) => item.id)).toEqual([row(1).id]);
  });
});
