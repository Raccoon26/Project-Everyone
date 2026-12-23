import { beforeAll, expect, it } from "vitest";
import { buildBank } from "../../packages/assessment-engine/src/bank.ts";
import { gradingProjection } from "../../packages/assessment-engine/src/grading/projection.ts";
import type { Registry } from "../../packages/content-schema/src/model.ts";
import {
  publication,
  type PublicRecord,
} from "../../packages/content-schema/src/publication.ts";
import { validateRegistry } from "../../packages/content-schema/src/validation.ts";
import { gradingRecords } from "../fixtures/grading.ts";
import { textbookFixture } from "../fixtures/learning.ts";
import { testRaster, testTone } from "../fixtures/media-bytes.ts";

const release = {
  channel: "test",
  id: "grading-test",
  asOf: "2026-06-01",
} as const;
let registry: Registry;
let exact: PublicRecord[];
beforeAll(async () => {
  const raster = await testRaster();
  const tone = testTone();
  registry = validateRegistry(
    textbookFixture((disciplines) =>
      gradingRecords(disciplines, raster.file, tone.file),
    ).registry,
  );
  exact = publication(registry, release).records;
});
const project = (records: PublicRecord[]) =>
  gradingProjection(
    records,
    buildBank(records, release.asOf).fixed,
    release.asOf,
  );

it("projects the 22 disciplines and a new discipline from a verified test registry while retaining zero public records", () => {
  const bank = buildBank(exact, release.asOf);
  expect(bank.fixed).toHaveLength(25);
  expect(
    new Set(bank.fixed.flatMap((item) => item.row.facets.disciplines)).size,
  ).toBe(23);
  expect(new Set(bank.fixed.map((item) => item.row.facets.level)).size).toBe(
    10,
  );
  const views = project(exact);
  expect(views.filter(Boolean)).toHaveLength(25);
  expect(views.filter((item) => item?.feedback.rubric)).toHaveLength(7);
  const fractions = views.find(
    (item) => item?.bundle.question.id === "question:dev08-1",
  );
  expect(fractions?.hints).toHaveLength(2);
  expect(fractions?.media[0]).toMatchObject({
    id: "diagram:dev08-fraction-bars",
    revision: 1,
  });
  expect(JSON.stringify(views)).not.toMatch(
    /DEV07_(?:PRIVATE|RESTRICTED|ANSWER_ONLY)/u,
  );
  expect(
    publication(registry, {
      channel: "public",
      id: "grading-product",
      asOf: release.asOf,
    }).records,
  ).toEqual([]);
});

it("withholds missing, expired, protected, and unapproved grading assets", () => {
  const models = exact.filter(({ id }) => id !== "answer:dev08-1");
  expect(() => project(models)).toThrow(/Missing approved grading answer/u);
  const policy = exact.find(({ id }) => id === "grading-contract:dev08-1")!;
  const amended = (changes: Record<string, unknown>) =>
    exact.map((record) =>
      record !== policy
        ? record
        : {
            ...record,
            data: {
              ...record.data,
              policy: {
                ...(record.data.policy as Record<string, unknown>),
                ...changes,
              },
            },
          },
    );
  expect(() => project(amended({ reveal: "protected" }))).toThrow(
    /Protected policy/u,
  );
  expect(() => project(amended({ endsBefore: "2026-05-31" }))).toThrow(
    /Inactive policy/u,
  );
  expect(() =>
    project(
      amended({ curriculum: { id: "curriculum:dev08-regional", revision: 2 } }),
    ),
  ).toThrow(/exact approved linked revisions/u);
  const withdrawn = structuredClone(registry);
  withdrawn.records.find(({ id }) => id === "answer:dev08-1")!.state =
    "WITHDRAWN";
  expect(() => publication(withdrawn, release)).toThrow();
  const rights = structuredClone(registry);
  rights.rights = rights.rights.filter(
    ({ target }) => target.id !== "answer:dev08-1",
  );
  expect(() => publication(rights, release)).toThrow();
});

it("projects a legacy question's exact solution when its answer has no explanation link", () => {
  const answer = exact.find(({ id }) => id === "answer:dev08-1")!;
  const solution = answer.links.find(({ role }) => role === "explanation")!;
  const question = exact.find(({ id }) => id === "question:dev08-1")!;
  const legacy = exact.map((record) => {
    if (record === answer)
      return {
        ...record,
        links: record.links.filter(({ role }) => role !== "explanation"),
      };
    if (record === question)
      return {
        ...record,
        links: [
          ...record.links.filter(({ role }) => role !== "solution"),
          { role: "solution", target: solution.target },
        ],
      };
    return record;
  });
  expect(
    project(legacy).find((view) => view?.bundle.question.id === question.id)
      ?.feedback.explanation,
  ).toEqual(solution.target);
  expect(() =>
    project(legacy.filter((record) => record.id !== solution.target.id)),
  ).toThrow(/Missing approved grading answerExplanation/u);
});
