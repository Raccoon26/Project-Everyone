import { describe, expect, it } from "vitest";
import {
  curriculumDetails,
  levelAlignment,
  periodStatus,
} from "../../packages/content-schema/src/curriculum.ts";
import {
  projectEducation,
  writeEducation,
} from "../../packages/content-schema/src/education-build.ts";
import {
  compareEditions,
  editionKey,
  territory,
} from "../../packages/content-schema/src/education-view.ts";
import { publication } from "../../packages/content-schema/src/publication.ts";
import { validateRegistry } from "../../packages/content-schema/src/validation.ts";
import { ref } from "../fixtures/content-engine.ts";
import { educationRecords } from "../fixtures/education.ts";
import { gradingRecords } from "../fixtures/grading.ts";
import { textbookFixture } from "../fixtures/learning.ts";
import { testRaster, testTone } from "../fixtures/media-bytes.ts";

const png = (await testRaster()).file;
const wav = testTone().file;
const data = textbookFixture((disciplines, existing) => {
  const bank = gradingRecords(disciplines, png, wav, true);
  return [...bank, ...educationRecords(disciplines, [...existing, ...bank])];
});
data.registry.countries.push("KR", "CA");
data.registry.subdivisions.push({ code: "CA-QC", parent: "CA" });
const registry = validateRegistry(data.registry);
const release = {
  id: "education-test",
  asOf: "2026-06-01",
  channel: "test",
} as const;
const editions = projectEducation(publication(registry, release).records);
const get = (id: string, revision: number) =>
  editions.find((row) => row.id === id && row.revision === revision)!;

describe("regional curriculum and examination releases", () => {
  it("projects the original and exact translated titles across countries and disciplines", () => {
    const local = editions.filter(({ kind }) => kind === "curriculum");
    expect(local).toHaveLength(10);
    expect(new Set(local.map(({ scope }) => territory(scope)))).toEqual(
      new Set(["KR", "JP", "NZ", "CA-QC", "international"]),
    );
    const current = get("curriculum:dev18-jp", 2);
    expect(current.locale).toBe("ja");
    expect(current.translations.map(({ locale }) => locale)).toEqual(["ko"]);
    expect(get(current.id, 1).translations).toEqual([]);
    expect(current.relatedEditions.map(editionKey)).toContain(
      "curriculum:dev18-jp@1",
    );
    const subjects = new Set(
      local.flatMap(({ mappings }) =>
        mappings.flatMap(({ alignment }) => alignment?.subject ?? []),
      ),
    );
    expect(subjects.size).toBe(23);
    expect(
      new Set(
        local.flatMap(({ mappings }) =>
          mappings.map(({ alignment }) => alignment?.relation),
        ),
      ).size,
    ).toBe(6);
    expect(current.sources[0]?.publishedOn).toBe("2026-01-01");
  });

  it("shows shared and unlisted items, sequence movement, and half-open applicability", () => {
    const old = get("curriculum:dev18-jp", 1),
      next = get(old.id, 2);
    const other = get("curriculum:dev18-nz", 2);
    expect(periodStatus(old.curriculum!.period, "2026-03-31")).toBe("current");
    expect(periodStatus(old.curriculum!.period, "2026-04-01")).toBe("ended");
    expect(periodStatus(other.curriculum!.period, "2026-04-01")).toBe(
      "upcoming",
    );
    const changes = compareEditions(old, next)!;
    expect(changes.some(({ left, right }) => !left && right)).toBe(true);
    expect(
      changes.some(
        ({ left, right }) =>
          left && right && left.positions.join() !== right.positions.join(),
      ),
    ).toBe(true);
    expect(
      compareEditions(next, other)?.filter(({ left, right }) => left && right),
    ).toHaveLength(1);
    expect(compareEditions(next, { ...other, mappings: [] })).toBeNull();
  });

  it("rejects invalid mappings, duplicated positions, and absent exact exam revisions", () => {
    const old = get("curriculum:dev18-kr", 1).curriculum!;
    expect(
      curriculumDetails.safeParse({
        ...old,
        period: { ...old.period, endsBefore: old.period.effectiveOn },
      }).success,
    ).toBe(false);
    const alignment = get("curriculum:dev18-kr", 2).mappings[0]!.alignment!;
    expect(
      levelAlignment.safeParse({ ...alignment, relation: "none", levels: [3] })
        .success,
    ).toBe(false);
    const bad = structuredClone(registry);
    const curriculum = bad.records.find(
      ({ id, revision }) => id === "curriculum:dev18-kr" && revision === 1,
    )!;
    const link = curriculum.links.find(({ role }) => role === "mapping")!;
    const item = bad.records.find(({ id }) => id === link.target.id)!;
    bad.records.push({ ...item, id: "curriculum-mapping:duplicate-dev18" });
    curriculum.links.push(ref("mapping", bad.records.at(-1)!));
    const exam = bad.records.find(({ id }) => id === "exam:dev18-practice")!;
    exam.links.push(ref("curriculum", { id: curriculum.id, revision: 99 }));
    expect(() => validateRegistry(bad)).toThrow(/DUPLICATE_MAPPING/u);
    expect(() => validateRegistry(bad)).toThrow(
      /UNKNOWN_REFERENCE|MISSING_REFERENCE/u,
    );
  });

  it("blocks unverified provenance and a withdrawn exam from being projected", () => {
    const missing = structuredClone(registry);
    const source = missing.sources.find(
      ({ target }) => target.id === "curriculum:dev18-jp",
    )!;
    source.type = "other";
    expect(() => publication(missing, release)).toThrow(
      /EDUCATION_OFFICIAL_SOURCE/u,
    );
    const retired = structuredClone(registry);
    retired.tombstones.push({
      id: "exam:dev18-school",
      revision: 1,
      reason: "retired",
      on: release.asOf,
    });
    expect(() => publication(retired, release)).toThrow(/NOT_PUBLISHABLE/u);
    retired.records.find(
      ({ id, revision }) => id === "exam:dev18-school" && revision === 1,
    )!.state = "WITHDRAWN";
    expect(
      projectEducation(publication(retired, release).records).some(
        ({ id, revision }) => id === "exam:dev18-school" && revision === 1,
      ),
    ).toBe(false);
    expect(() =>
      publication(registry, {
        ...release,
        channel: "public",
        members: [{ id: "curriculum:dev18-jp", revision: 1 }],
      }),
    ).toThrow(/WRONG_CHANNEL/u);
  });

  it("pins revised practice policies and creates deterministic partition descriptors", async () => {
    const first = get("exam:dev18-practice", 1),
      second = get(first.id, 2);
    expect(first.exam?.duration).toBe(30);
    expect(second.exam?.sections[0]?.points).toBe(25);
    expect(first.policies).toHaveLength(5);
    expect(second.policies.map(editionKey)).not.toEqual(
      first.policies.map(editionKey),
    );
    const index = await writeEducation(undefined, editions);
    expect(
      (await writeEducation(undefined, editions.toReversed())).index,
    ).toEqual(index.index);
    expect(index.index.curriculum["CA-QC"]).toHaveLength(1);
    expect(index.packs.length).toBe(8);
  });
});
