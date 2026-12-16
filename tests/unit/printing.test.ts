import { expect, it } from "vitest";
import type { QuestionRow } from "../../packages/assessment-engine/src/contracts.ts";
import {
  selectQuestions,
  sheetTotal,
} from "../../packages/planning-engine/src/printing.ts";

function row(id: string, revision = 1, signature = id): QuestionRow {
  return {
    key: { id: `question:${id}`, revision },
    title: id,
    signature,
    facets: {
      disciplines: [],
      topics: [],
      courses: [],
      units: [],
      curricula: [],
      exams: [],
      scope: { kind: "international" },
      locale: "ko",
      level: 2,
      difficulty: "standard",
      type: "choice",
    },
  };
}

it("replays a seeded selection and prevents repeated IDs and equivalent content", () => {
  const rows = [
    row("a", 2),
    row("b"),
    row("a"),
    row("equivalent", 1, "b"),
    row("c"),
  ];
  const result = selectQuestions(rows, 5, 42);
  expect(result).toEqual(selectQuestions(rows.toReversed(), 5, 42));
  expect(new Set(result.map(({ key }) => key.id)).size).toBe(3);
  expect(new Set(result.map(({ signature }) => signature)).size).toBe(3);
  expect(() => selectQuestions(rows, 201, 1)).toThrow();
});

it("adds decimal allocations exactly and rejects double counting", () => {
  expect(sheetTotal([row("a"), row("b")], [0.1, 0.2])).toBe(0.3);
  expect(() => sheetTotal([row("a"), row("a", 2)], [1, 2])).toThrow(
    /Duplicate/u,
  );
  expect(() => sheetTotal([row("a"), row("b")], [1.005, 3])).toThrow(
    /Invalid points/u,
  );
});
