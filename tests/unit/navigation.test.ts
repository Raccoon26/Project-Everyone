import { describe, expect, it } from "vitest";
import registry from "../../content/foundation/registry.json" with { type: "json" };
import listing from "../../content/navigation/catalog.json" with { type: "json" };
import fixture from "../fixtures/navigation.json" with { type: "json" };
import { buildCatalog } from "../../apps/web/src/navigation/catalog.ts";
import {
  entryIsSafe,
  normalizeQuery,
  readQuery,
  selectEntries,
  queryUrl,
  type Entry,
} from "../../apps/web/src/navigation/query.ts";
import { subjectPath } from "../../apps/web/src/navigation/paths.ts";
import { canShowAd } from "../../packages/design-system/src/layout.ts";

const sample = buildCatalog(registry.disciplines, listing);
const entries: Entry[] = sample.courses.map((item) => ({
  href: item.href,
  title: item.name,
  intro: item.intro,
  kind: "course",
  subject: item.subjectSlug,
  subjectName: item.subjectName,
  topic: item.topicSlug ? item.subjectSlug + "/" + item.topicSlug : undefined,
  topicName: item.topicName,
  level: item.level,
  keywords: item.aliases,
}));

describe("catalog and routing", () => {
  it("projects all 22 disciplines, nested paths and unique listed courses", () => {
    expect(sample.subjects.map(({ id }) => id)).toEqual(
      registry.disciplines.map(({ id }) => id),
    );
    expect(sample.topics.find(({ id }) => id === "topic:algebra")?.href).toBe(
      subjectPath("mathematics", "대수학"),
    );
    expect(sample.courses.length).toBe(9);
    expect(sample.subjectsById.get("discipline:16")?.name).toBe("법학");
    expect(
      sample.courses.some(({ subjectId }) => subjectId === "discipline:16"),
    ).toBe(false);
  });

  it("adds a 23rd discipline, nested subjects and many listed courses through data", () => {
    const data = buildCatalog(
      [...registry.disciplines, ...fixture.disciplines],
      {
        subjects: [...listing.subjects, ...fixture.subjects],
        topics: [...listing.topics, ...fixture.topics],
        courses: [...listing.courses, ...fixture.courses],
      },
    );
    expect(data.subjects).toHaveLength(23);
    expect(
      data.topics.filter(({ subjectId }) => subjectId === "discipline:23"),
    ).toHaveLength(4);
    expect(
      data.courses.filter(({ subjectId }) => subjectId === "discipline:23"),
    ).toHaveLength(11);
    expect(
      data.courses.some(
        ({ id }) => id === "course:fixture-12" || id === "course:fixture-13",
      ),
    ).toBe(false);
    expect(
      data.courses.find(({ id }) => id === "course:fixture-1")?.name.length,
    ).toBeGreaterThan(100);
  });

  it("keeps route and ID stable when names and listing order change", () => {
    const changedFields = registry.disciplines
      .map((item) => ({ ...item, name: item.name + " 改訂" }))
      .reverse();
    const changed = {
      ...listing,
      courses: listing.courses
        .map((item) => ({ ...item, name: item.name + " Advanced" }))
        .reverse(),
    };
    const projected = buildCatalog(changedFields, changed);
    expect(projected.courses[0]?.id).toBe(sample.courses.at(-1)?.id);
    expect(projected.courses[0]?.href).toBe(sample.courses.at(-1)?.href);
    expect(projected.subjectsById.get("discipline:01")?.href).toBe(
      "/subjects/mathematics/",
    );
  });

  it("creates a stable fallback when a registered field has no profile or catalog entries", () => {
    const data = buildCatalog([{ id: "discipline:novel", name: "신규 분야" }], {
      subjects: [],
      topics: [],
      courses: [],
    });
    expect(data.subjects[0]?.href).toBe("/subjects/field-novel/");
    expect(data.courses).toEqual([]);
  });

  it.each(["draft", "archived"])(
    "hides dependent topics and courses if visibility is %s",
    (visibility) => {
      const hidden = buildCatalog(registry.disciplines, {
        ...listing,
        subjects: listing.subjects.map((item) =>
          item.id === "discipline:01" ? { ...item, visibility } : item,
        ),
      });
      expect(hidden.subjectsById.has("discipline:01")).toBe(false);
      expect(
        hidden.topics.some((item) => item.subjectId === "discipline:01"),
      ).toBe(false);
      expect(
        hidden.courses.some((item) => item.subjectId === "discipline:01"),
      ).toBe(false);
    },
  );

  it.each([
    { ...listing, courses: [...listing.courses, listing.courses[0]] },
    {
      ...listing,
      topics: [
        ...listing.topics,
        { ...listing.topics[0], id: "topic:duplicate-route" },
      ],
    },
    {
      ...listing,
      courses: [{ ...listing.courses[0], topicId: "topic:mechanics" }],
    },
    {
      ...listing,
      courses: [{ ...listing.courses[0], subjectId: "discipline:999" }],
    },
    {
      ...listing,
      courses: [{ ...listing.courses[0], visibility: "approved-looking" }],
    },
    { ...listing, courses: [{ ...listing.courses[0], level: 10 }] },
    {
      ...listing,
      subjects: [{ ...listing.subjects[0], related: ["discipline:unknown"] }],
    },
    {
      ...listing,
      courses: [{ ...listing.courses[0], id: "javascript:course" }],
    },
    {
      ...listing,
      courses: [{ ...listing.courses[0], slug: "//outside.example" }],
    },
  ])(
    "rejects duplicate, unavailable references, or invalid build input %#",
    (input) => {
      expect(() => buildCatalog(registry.disciplines, input)).toThrow();
    },
  );
});

describe("local query", () => {
  it.each([
    ["미적분학", "미적분학 I"],
    ["日本語", "일본어 기초"],
    ["  CALCULUS   1 ", "미적분학 I"],
    ["  Ｃ＋＋ ", "프로그래밍 입문"],
    ["  統計無關  ", undefined],
    ["물리학 에너지", "고전역학 입문"],
  ])("normalizes and searches %s", (q, title) => {
    const result = selectEntries(
      entries,
      readQuery(new URLSearchParams({ q }), entries).filters,
    );
    expect(result.items[0]?.title).toBe(title);
  });

  it("combines related subject, scoped topic, level and sorting", () => {
    const params = new URLSearchParams({
      subject: "mathematics",
      topic: "mathematics/대수학",
      level: "3",
      sort: "name",
    });
    const { filters, invalid } = readQuery(params, entries);
    expect(invalid).toBe(false);
    expect(
      selectEntries(entries, filters).items.map(({ title }) => title),
    ).toEqual(["대수학의 기초"]);
    expect(
      new URL(
        queryUrl("/courses/", filters),
        "http://localhost",
      ).searchParams.get("topic"),
    ).toBe("mathematics/대수학");
    expect(normalizeQuery("  Ａ\tＢ  ")).toBe("a b");
  });

  it("resolves invalid filters independently and bounds long queries and pages", () => {
    const params = new URLSearchParams({
      subject: "nonexistent",
      topic: "nonexistent",
      level: "10",
      sort: "bogus",
      page: "-1",
      q: "学".repeat(140),
    });
    const { filters, invalid, truncated } = readQuery(params, entries);
    expect({ invalid, truncated }).toEqual({ invalid: true, truncated: true });
    expect(filters).toEqual({
      q: "学".repeat(120),
      subject: "",
      topic: "",
      level: "",
      sort: "",
      page: 1,
    });
    const data = selectEntries(entries, { ...filters, q: "", page: 999 });
    expect(data).toMatchObject({ page: 2, total: 9, pages: 2 });
    expect(data.items).toHaveLength(3);
  });

  it("rejects browser payloads with non-public paths or dangerous URL values", () => {
    const item = entries[0]!;
    expect(entryIsSafe(item)).toBe(true);
    expect(
      entryIsSafe({ ...item, href: subjectPath("mathematics", "대수학") }),
    ).toBe(true);
    for (const href of [
      "javascript:alert(1)",
      "//other.example/",
      "/subjects/%2e%2e/",
      "/courses/%2F/",
      "/%5Cother.example/",
      "/design-system/",
      "/subjects/math/?q=1",
    ]) {
      expect(entryIsSafe({ ...item, href })).toBe(false);
    }
  });

  it("keeps unfilled public ads and restricted layouts disabled", () => {
    expect(canShowAd({ layout: "portal", eligible: false })).toBe(false);
    expect(
      canShowAd({ layout: "portal", eligible: true, childMode: true }),
    ).toBe(false);
    expect(
      canShowAd({ layout: "assessment", eligible: true, examInProgress: true }),
    ).toBe(false);
    for (const layout of [
      "login",
      "admin",
      "institution",
      "print",
      "recovery",
    ] as const) {
      expect(canShowAd({ layout, eligible: true })).toBe(false);
    }
  });
});
