import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  openSearchBuild,
  publishSearch,
  updateSearch,
  verifySearch,
} from "../../packages/content-schema/src/search/build.ts";
import {
  assetRoot,
  type SearchInput,
} from "../../packages/content-schema/src/search/model.ts";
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
