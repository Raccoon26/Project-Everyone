import { describe, expect, it } from "vitest";
import {
  addRevision,
  concept,
  day,
  record,
  ref,
  registry,
  reviewed,
  target,
  testRelease,
  topic,
  unit,
} from "../fixtures/content-engine.ts";
import { validateFoundationRegistry } from "../../packages/content-schema/src/index.ts";
import { validateRegistry } from "../../packages/content-schema/src/validation.ts";
import { verifyRegistration } from "../../packages/content-schema/src/change.ts";
import {
  initialLanguage,
  localizedRevision,
  compareRegions,
  regionalStatus,
  resolveLearningEvent,
} from "../../packages/content-schema/src/access.ts";
import { publication } from "../../packages/content-schema/src/publication.ts";
import { levels } from "../../packages/content-schema/src/levels.ts";
import { models, type Kind } from "../../packages/content-schema/src/model.ts";
import {
  projectNavigation,
  upgradeNavigation,
} from "../../packages/content-schema/src/navigation.ts";
import { migrate, readWorkspace } from "../../tools/content-input.ts";
import foundation from "../../content/foundation/registry.json" with { type: "json" };
import listing from "../../content/navigation/catalog.json" with { type: "json" };
import groups from "../../content/navigation/groups.json" with { type: "json" };
import countries from "../../content/foundation/country-languages.json" with { type: "json" };

const base = { summary: "Synthetic explanation" };
const prose = { body: "Fixture only" };
const picture = { alt: "Synthetic alt" };
const regulatory = record(
  "regional-content:jp-rule",
  "regionalContent",
  {
    domain: "law",
    instrument: "synthetic-law",
    body: "Synthetic rule",
    dates: {
      asOf: day,
      effectiveOn: "2026-02-01",
      endsBefore: "2026-12-01",
      reviewedOn: day,
      reviewBy: "2027-01-01",
    },
  },
  {
    locale: "ko",
    scope: { kind: "subdivision", country: "JP", subdivision: "JP-13" },
    links: [ref("jurisdiction", { id: "jurisdiction:jp-test", revision: 1 })],
  },
);
const jurisdiction = record("jurisdiction:jp-test", "jurisdiction", {
  authority: "Fixture authority",
  code: "fixture-jp",
});
const translation = record(
  "translation:delta-ko",
  "translation",
  {
    translatedTitle: "합성 번역",
    body: "합성 검토 번역",
    terminology: ["합성 용어"],
  },
  { locale: "ko", links: [ref("original", concept)] },
);
const event = {
  eventId: "event-1",
  contentId: unit.id,
  contentRevision: 1,
  questionId: "question:sample",
  questionRevision: 1,
  assessmentVersion: 3,
  recordedAt: "2026-01-03T10:00:00Z",
};
const emit = (records: ReturnType<typeof reviewed>) =>
  publication(validateRegistry(records), testRelease).records;

describe("versioned content registration", () => {
  it("defines strict payloads for all 48 editorial types", () => {
    const payloads: Record<Kind, Record<string, unknown>> = {
      discipline: { intro: "Fixture" },
      topic: { intro: "Fixture" },
      course: {
        intro: "Fixture",
        level: 5,
        objectives: [],
        prerequisites: [],
        outline: [],
        aliases: [],
      },
      unit: base,
      concept: base,
      learningObjective: { outcome: "Fixture" },
      prerequisite: { reason: "Fixture" },
      relatedConcept: { reason: "Fixture" },
      knowledgeRelation: { relation: "shared", reason: "Fixture" },
      levelFramework: {
        code: "jp",
        system: "national",
        levels: [{ code: "a", label: "Fixture" }],
      },
      curriculum: { authority: "Fixture", year: 2026 },
      curriculumMapping: { levelCode: "a", order: 0 },
      explanation: prose,
      definition: prose,
      proof: prose,
      derivation: prose,
      example: prose,
      summary: prose,
      glossary: { term: "Fixture", definition: "Fixture" },
      reference: {
        note: "Fixture",
        locator: "https://example.invalid/reference",
      },
      learningResource: { description: "Fixture" },
      question: { prompt: "Fixture", type: "numeric" },
      questionStimulus: { body: "Synthetic passage" },
      questionGenerator: {
        module: "linear-equation",
        version: 1,
        level: 3,
        difficulty: "standard",
        type: "numeric",
        parameters: {},
      },
      answer: { response: "Fixture" },
      answerExplanation: prose,
      hint: { clue: "Fixture", order: 1 },
      assessment: { version: 1, instructions: "Fixture" },
      rubric: { criteria: [{ label: "Fixture", weight: 1 }] },
      gradingContract: { engine: "numeric-tolerance", tolerance: 0.01 },
      exam: { durationMinutes: 25, period: "Fixture" },
      examFramework: { authority: "Fixture", code: "Fixture" },
      experiment: { objective: "Fixture", description: "Fixture" },
      experimentModule: {
        moduleKey: "fixture",
        contractVersion: 1,
        description: "Fixture",
      },
      simulationConfiguration: { parameters: { value: 2 } },
      image: { ...picture, format: "png" },
      audio: { title: "Fixture", seconds: 2, transcript: "Fixture" },
      diagram: { ...picture, description: "Fixture" },
      chart: { ...picture, series: [{ label: "Fixture", values: [1] }] },
      map: { ...picture, regionLabel: "Fixture" },
      mediaReference: { usage: "Fixture" },
      locale: { code: "mi", name: "Māori", direction: "ltr" },
      translation: translation.data,
      country: { code: "NZ", name: "Aotearoa New Zealand" },
      subdivision: { code: "NZ-AUK", name: "Auckland" },
      jurisdiction: jurisdiction.data,
      regionalContent: regulatory.data,
      localizedTerminology: { term: "Fixture", equivalent: "Fixture" },
    };
    expect(Object.keys(payloads)).toHaveLength(48);
    for (const [kind, payload] of Object.entries(payloads)) {
      const schema = models[kind as Kind].schema;
      expect(schema.safeParse(payload).success, kind).toBe(true);
      expect(
        schema.safeParse({ ...payload, unexpected: "reject" }).success,
        kind,
      ).toBe(false);
    }
  });

  it("accepts concurrent revisions and historical exact references in both schema versions", () => {
    const old = foundation.records[0]!;
    expect(
      validateFoundationRegistry({
        ...foundation,
        records: [...foundation.records, { ...old, revision: 2 }],
      }).records,
    ).toHaveLength(3);
    const next = addRevision(concept);
    expect(
      validateRegistry(registry([next, unit, concept])).records,
    ).toHaveLength(3);
    expect(() => validateRegistry(registry([concept, next, next]))).toThrow(
      /DUPLICATE_REVISION/,
    );
    expect(() =>
      validateRegistry(
        registry([concept, { ...next, previous: target(next) }]),
      ),
    ).toThrow(/REVISION_CHAIN/);
  });

  it("rejects unsupported versions, missing refs, inconsistent kinds, unsafe field types and dates", () => {
    expect(() => validateRegistry({ ...registry(), schemaVersion: 3 })).toThrow(
      /schemaVersion/,
    );
    expect(() => validateRegistry(registry([unit]))).toThrow(
      /MISSING_REFERENCE/,
    );
    expect(() =>
      validateRegistry(
        registry([concept, { ...unit, links: [ref("concept", unit)] }]),
      ),
    ).toThrow(/REFERENCE_TYPE[\s\S]*SELF_REFERENCE/);
    expect(() =>
      validateRegistry(registry([{ ...concept, changedOn: "2026-02-30" }])),
    ).toThrow(/changedOn/);
    expect(() =>
      validateRegistry(registry([{ ...concept, locale: "en-us" }])),
    ).toThrow(/locale/);
    expect(() =>
      validateRegistry(
        registry([{ ...concept, scope: { kind: "country", country: "DE" } }]),
      ),
    ).toThrow(/UNKNOWN_COUNTRY/);
    expect(() =>
      validateRegistry(
        registry([
          record("image:bad", "image", {
            alt: "Unsafe",
            format: "png",
            locator: "javascript:alert(1)",
          }),
        ]),
      ),
    ).toThrow(/locator/);
    expect(() =>
      validateRegistry(
        registry([
          record("explanation:bad", "explanation", {
            body: "<script>bad</script>",
          }),
        ]),
      ),
    ).toThrow(/raw HTML/);
    expect(() =>
      validateRegistry(
        registry([
          record("explanation:bad", "explanation", {
            body: "Fixture",
            format: "mdx",
          }),
        ]),
      ),
    ).toThrow(/format/);
  });

  it("rejects cycles in prerequisite and hierarchy links and accepts related concept cycles", () => {
    const other = record("concept:other", "concept", base);
    const pair = (role: string) => [
      { ...concept, links: [ref(role, other)] },
      { ...other, links: [ref(role, concept)] },
    ];
    expect(validateRegistry(registry(pair("related"))).records).toHaveLength(2);
    expect(() => validateRegistry(registry(pair("prerequisite")))).toThrow(
      /PREREQUISITE_CYCLE/,
    );
    const first = record("discipline:a", "discipline", { intro: "Fixture" });
    const second = record("discipline:b", "discipline", { intro: "Fixture" });
    expect(() =>
      validateRegistry(
        registry([
          { ...first, links: [ref("parent", second)] },
          { ...second, links: [ref("parent", first)] },
        ]),
      ),
    ).toThrow(/HIERARCHY_CYCLE/);
  });

  it("enforces valid lifecycle changes and keeps published and approved revisions immutable", () => {
    const current = reviewed([concept]).records[0]!;
    expect(() =>
      verifyRegistration(registry([concept]), registry([current])),
    ).toThrow(/STATE_TRANSITION/);
    expect(() =>
      verifyRegistration(
        registry([current]),
        registry([{ ...current, title: "Edited" }]),
      ),
    ).toThrow(/IMMUTABLE_REVISION/);
    expect(
      verifyRegistration(
        registry([current]),
        registry([{ ...current, state: "PUBLISHED" }, addRevision(current)]),
      ).change,
    ).toHaveLength(2);
  });

  it("migrates the 22 fields, 22 topics and nine preparation listings with identical IDs and routes", async () => {
    const initial = await readWorkspace();
    const { catalog } = projectNavigation(initial.registry);
    expect(catalog.subjects.map(({ id }) => id)).toEqual(
      foundation.disciplines.map(({ id }) => id),
    );
    expect(catalog.topics.map(({ id }) => id)).toEqual(
      listing.topics.map(({ id }) => id),
    );
    expect(
      catalog.courses.map(({ id, level, href }) => [id, level, href]),
    ).toEqual(
      listing.courses.map(({ id, level, slug }) => [
        id,
        level,
        "/courses/" + slug + "/",
      ]),
    );
    const migrated = await migrate(initial.registry);
    expect(migrated.registry).toEqual(initial.registry);
    expect(initial.legacyArchive).toEqual(foundation);
    const standalone = await migrate(foundation);
    expect(standalone.legacyArchive?.records).toEqual(foundation.records);
    expect(
      standalone.registry.records.every((item) => item.purpose === "listing"),
    ).toBe(true);
    expect(levels).toEqual([
      "유아",
      "초등 저학년",
      "초등 고학년",
      "중학교",
      "고등학교",
      "대학 입문",
      "대학 전공",
      "대학 심화",
      "대학원",
      "전문 연구 및 실무",
    ]);
  });

  it("projects native v2 listing and previous slug without changing the navigation code", () => {
    const field = record(
      "discipline:23",
      "discipline",
      { intro: "Native field" },
      {
        purpose: "listing",
        origin: "authored",
        slug: "native-field",
        visibility: "listed",
      },
    );
    const renamed = addRevision(field, { slug: "native-renamed" });
    const course = record(
      "course:engine-demo",
      "course",
      {
        intro: "Native course",
        level: 5,
        objectives: ["Fixture"],
        prerequisites: [],
        outline: [],
        aliases: [],
      },
      {
        purpose: "listing",
        origin: "authored",
        slug: "engine-demo",
        visibility: "listed",
        links: [ref("subject", field), ref("topic", topic)],
      },
    );
    const overlay = registry([
      field,
      renamed,
      { ...topic, origin: "authored" },
      course,
    ]);
    overlay.subdivisions = overlay.subdivisions.filter(
      ({ code }) => code === "NZ-AUK",
    );
    overlay.aliases.push({ from: "/subjects/native-field/", to: field.id });
    const result = projectNavigation(
      upgradeNavigation(foundation, listing, groups, overlay).registry,
    );
    expect(result.catalog.subjects).toHaveLength(23);
    expect(result.catalog.topics).toHaveLength(23);
    expect(result.catalog.courses).toHaveLength(10);
    expect(result.aliases).toEqual([
      {
        from: "/subjects/native-field/",
        href: "/subjects/native-renamed/",
        name: field.title,
      },
    ]);
    for (const route of [
      "/subjects/%2e%2e/",
      "/subjects/%2fescape/",
      "/courses/test/page/",
      "/subjects/mathematics/",
    ]) {
      expect(() => {
        const modified = upgradeNavigation(foundation, listing, groups, {
          ...overlay,
          aliases: [{ from: route, to: field.id }],
        });
        projectNavigation(modified.registry);
      }).toThrow();
    }
  });
});

describe("publication and learning history", () => {
  it("excludes drafts and synthetic records, and projects only public fields from a test release", () => {
    const validated = validateRegistry(reviewed([concept, unit]));
    expect(
      publication(validated, { ...testRelease, channel: "public" }).records,
    ).toEqual([]);
    expect(() =>
      publication(validated, {
        ...testRelease,
        channel: "public",
        members: [target(concept)],
      }),
    ).toThrow(/WRONG_CHANNEL/);
    const data = JSON.stringify(publication(validated, testRelease).records);
    expect(data).toContain("Synthetic attribution");
    for (const privateValue of [
      "test-author",
      "test-reviewer",
      "test-publisher",
      "Synthetic evidence",
      "Synthetic approval",
      "Synthetic holder",
    ]) {
      expect(data).not.toContain(privateValue);
    }
    expect(() =>
      publication(validated, { ...testRelease, members: [target(unit)] }),
    ).toThrow(/PRIVATE_REFERENCE/);
  });

  it("rejects claimed formal reviewer roles until the trusted authority is connected", () => {
    const claim = reviewed([{ ...concept, origin: "authored" }]);
    const data = validateRegistry(claim);
    const release = { ...testRelease, channel: "public" };
    expect(() => publication(data, release)).toThrow(/AUTHORITY_UNCONFIGURED/);
    expect(() =>
      publication(data, release, (actor) => actor === "test-reviewer"),
    ).toThrow(/APPROVAL_MISSING/);
    const projected = publication(
      data,
      release,
      (actor, role) =>
        (actor === "test-reviewer" && role === "reviewer") ||
        (actor === "test-publisher" && role === "publisher"),
    );
    expect(projected.records.map(({ id }) => id)).toEqual([concept.id]);
  });

  it("requires current approvals, passed peer reviews and independently verified rights", () => {
    const initial = reviewed([concept]);
    expect(() =>
      emit({
        ...initial,
        records: [{ ...initial.records[0]!, title: "Changed after review" }],
      }),
    ).toThrow(/APPROVAL_MISSING/);
    expect(() =>
      emit({
        ...initial,
        reviews: initial.reviews.filter(
          (review) => review.type !== "accessibility",
        ),
      }),
    ).toThrow(/REVIEW_MISSING/);
    expect(() =>
      emit({
        ...initial,
        rights: initial.rights.map((right) => ({
          ...right,
          redistribute: false,
        })),
      }),
    ).toThrow(/RIGHTS_MISSING/);
    expect(() =>
      emit({
        ...initial,
        licenses: initial.licenses.map((license) => ({
          ...license,
          status: "pending",
        })),
      }),
    ).toThrow(/RIGHTS_MISSING/);
    expect(() => emit({ ...initial, sources: [], rights: [] })).toThrow(
      /SOURCE_MISSING/,
    );
    expect(() =>
      emit({
        ...initial,
        approvals: initial.approvals.map((item) => ({
          ...item,
          actor: "test-reviewer",
        })),
      }),
    ).toThrow(/APPROVAL_MISSING/);
  });

  it("uses verified translations only for their exact original revision and returns source language", () => {
    const revised = addRevision(concept, { title: "Renamed original" });
    const data = reviewed([concept, revised, translation]);
    const projected = emit(data);
    expect(localizedRevision(projected, concept, "ko").state).toBe(
      "translated",
    );
    expect(localizedRevision(projected, revised, "ko")).toMatchObject({
      state: "stale-translation",
      sourceLocale: "en",
      revisions: [2, 1],
    });
    expect(localizedRevision(projected, revised, "fr")).toMatchObject({
      state: "unsupported-locale",
      sourceLocale: "en",
    });
    expect(() =>
      emit({
        ...data,
        reviews: data.reviews.filter((item) => item.type !== "terminology"),
      }),
    ).toThrow(/REVIEW_MISSING/);
  });

  it("retains original revision pointers through reordering, answer correction, withdrawal and replacement", () => {
    const question = record("question:sample", "question", {
      prompt: "Fixture",
      type: "numeric",
    });
    const newQuestion = addRevision(question, {
      change: "answer-correction",
      impact: "reassess",
    });
    const newUnit = addRevision(unit, {
      title: "Renamed and moved unit",
      links: [ref("question", newQuestion), ref("concept", concept)],
    });
    const replacement = record("unit:replacement", "unit", {
      summary: "Fixture successor",
    });
    const data = registry([
      concept,
      newUnit,
      question,
      newQuestion,
      replacement,
    ]);
    data.tombstones.push({
      id: unit.id,
      revision: 1,
      on: "2026-04-01",
      reason: "rights",
    });
    data.replacements.push({
      from: target(unit),
      to: target(replacement),
      on: "2026-04-01",
    });
    const result = resolveLearningEvent(validateRegistry(data), event);
    expect(result.event).toEqual(event);
    expect(result.content).toMatchObject({
      state: "withdrawn",
      current: target(replacement),
    });
    expect(result.question).toMatchObject({
      state: "retained",
      target: target(question),
      current: target(newQuestion),
      impact: "reassess",
    });
  });

  it("checks region/date boundaries, overlap, review expiry and derived professional review", () => {
    const approved = reviewed([regulatory, jurisdiction]);
    expect(() => emit(approved)).toThrow(/EXPERT_REVIEW/);
    const included = reviewed([regulatory, jurisdiction], true);
    expect(
      compareRegions(emit(included), {
        country: "JP",
        subdivision: "JP-13",
        asOf: "2026-02-01",
      }),
    ).toMatchObject([{ applicability: "effective" }]);
    expect(
      compareRegions(emit(included), { country: "NZ", asOf: "2026-02-01" }),
    ).toEqual([]);
    expect(regionalStatus(regulatory, "2026-01-31").applicability).toBe(
      "scheduled",
    );
    expect(regionalStatus(regulatory, "2026-12-01").applicability).toBe(
      "expired",
    );
    expect(regionalStatus(regulatory, "2027-01-01").review).toBe("review-due");
    expect(() =>
      publication(validateRegistry(included), {
        ...testRelease,
        asOf: "2027-01-01",
      }),
    ).toThrow(/REVIEW_EXPIRED/);
    expect(() =>
      validateRegistry(
        registry([
          {
            ...regulatory,
            data: {
              ...regulatory.data,
              dates: {
                ...(regulatory.data.dates as object),
                endsBefore: "2026-02-01",
              },
            },
          },
          jurisdiction,
        ]),
      ),
    ).toThrow(/REGIONAL_PERIOD/);
    const other = { ...regulatory, id: "regional-content:other" };
    expect(() =>
      validateRegistry(reviewed([regulatory, other, jurisdiction], true)),
    ).toThrow(/REGIONAL_CONFLICT/);
    expect(
      emit(
        reviewed(
          [
            regulatory,
            {
              ...other,
              data: { ...other.data, instrument: "other-fixture-law" },
            },
            jurisdiction,
          ],
          true,
        ),
      ),
    ).toHaveLength(3);
  });

  it("defines priority for first-use display/explanation only, including unknown/VPN countries and supported scripts", () => {
    const setup = { supported: foundation.locales, countries };
    expect(
      initialLanguage({
        ...setup,
        saved: "ko",
        account: "fr",
        country: "JP",
        browser: ["ja"],
      }),
    ).toEqual({
      displayLocale: "ko",
      explanationLocale: "ko",
      source: "saved",
    });
    expect(
      initialLanguage({ ...setup, account: "ja", country: "KR" }).source,
    ).toBe("account");
    expect(
      initialLanguage({ ...setup, country: "CA", browser: ["fr-CA", "en-GB"] })
        .displayLocale,
    ).toBe("fr");
    expect(
      initialLanguage({ ...setup, country: "TW", browser: ["zh-CN"] })
        .displayLocale,
    ).toBe("zh-Hant");
    expect(
      initialLanguage({
        ...setup,
        country: "XX",
        browser: ["not a locale", "zh-TW"],
      }).displayLocale,
    ).toBe("zh-Hant");
    expect(
      initialLanguage({ ...setup, country: "T1", browser: ["mi-NZ"] }).source,
    ).toBe("default");
    expect(
      initialLanguage({
        ...setup,
        supported: ["en", "mi"],
        countries: { ...countries, NZ: ["mi", "en"] },
        country: "NZ",
      }).displayLocale,
    ).toBe("mi");
    expect(
      initialLanguage({
        ...setup,
        country: "JP",
        supported: ["en", "ko"],
        browser: ["ko-KR"],
      }).source,
    ).toBe("browser");
  });
});
