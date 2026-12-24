import { it, expect, describe } from "vitest";
import { readFoundation } from "../../tools/tri-language-foundations.ts";

function lesson() {
  const draft = {
    revision: 1,
    title: "검사용 수 배열",
    locale: "ko",
    scope: { kind: "international" },
    purpose: "learning",
    origin: "authored",
    author: "tri-language-author",
    state: "DRAFT",
    risk: "standard",
    createdOn: "2026-01-02",
    changedOn: "2026-01-02",
    change: "initial",
    reason: "Private fixture only",
    impact: "none",
    relearn: false,
    disciplines: ["discipline:01"],
  };
  const course = {
    ...draft,
    id: "course:foundation-test",
    kind: "course",
    links: [
      { role: "subject", target: { id: "discipline:01", revision: 1 } },
      { role: "units", target: { id: "unit:foundation-test", revision: 1 } },
    ],
    data: {
      level: 0,
      summary: "수의 순서",
      aliases: [],
      objectives: ["순서 읽기"],
      prerequisites: ["한 번씩 세기"],
      outline: ["앞과 뒤"],
    },
  };
  const unit = {
    ...draft,
    id: "unit:foundation-test",
    kind: "unit",
    links: [
      { role: "prerequisite", target: { id: "concept:counting", revision: 1 } },
    ],
    data: { level: 0, summary: "앞뒤 수 읽기" },
  };
  return [course, unit];
}
function parse(records: unknown[], shadow = false) {
  return readFoundation(
    Buffer.from(JSON.stringify({ records })),
    "test",
    () => shadow,
  );
}
describe("private first-edition foundation material", () => {
  it("accepts a bounded course and unit with an existing prerequisite", () =>
    expect(parse(lesson()).size).toEqual(2));
  it("cannot shadow editorial records or claim reviewed or published content", () => {
    expect(() => parse(lesson(), true)).toThrow();
    const [c, u] = lesson();
    for (const field of [
      { state: "APPROVED" },
      { state: "PUBLISHED" },
      { revision: 2 },
      { author: "someone-else" },
      { risk: "high" },
      { disciplines: ["discipline:02"] },
      { links: [] },
      { data: { summary: "unlinked", level: 1 } },
    ])
      expect(() => parse([c, { ...u, ...field }])).toThrow();
    expect(() => parse([c, u, c])).toThrow();
    expect(() => parse([c])).toThrow();
    expect(() =>
      parse([c, u, { ...u, id: "concept:foundation-test", kind: "concept" }]),
    ).toThrow();
    expect(() => parse(Array(49).fill(u))).toThrow();
  });
});
