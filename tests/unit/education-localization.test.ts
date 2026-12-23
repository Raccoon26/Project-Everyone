import { describe, expect, it } from "vitest";
import {
  educationCandidateProblems,
  educationCandidateSignals,
  educationLocalizationInventory,
} from "../../packages/content-schema/src/education-localization.ts";
import {
  addRevision,
  record,
  ref,
  registry,
} from "../fixtures/content-engine.ts";

const original = record(
  "concept:lq-three",
  "concept",
  { summary: "A whole is made of non-overlapping parts." },
  { origin: "authored", locale: "en" },
);
const translation = record(
  "translation:lq-three-ja",
  "translation",
  {
    body: "全体は重ならない部分から成り立ちます。",
    translatedTitle: "全体と部分",
    terminology: ["全体"],
  },
  { origin: "authored", locale: "ja", links: [ref("original", original)] },
);
const fixture = (...rows: ReturnType<typeof record>[]) => ({
  ...registry(rows),
  locales: ["en", "ja", "ko"],
});

describe("education localization checkpoint", () => {
  it("counts exact source editions and distinct target-language slots independently of revision count", () => {
    const result = educationLocalizationInventory(
      fixture(original, translation),
    );
    expect(result.summary).toMatchObject({
      supportedOriginals: 1,
      expected: 2,
      present: 1,
      missing: 1,
      originalsWithoutCandidate: 0,
      logicalTranslations: 1,
      independentReviewed: 0,
    });
    expect(result.sourceQueue[0]?.missing).toEqual(["ko"]);
    expect(result.summary.byLocale.en).toEqual({
      original: 1,
      expected: 0,
      present: 0,
      missing: 0,
    });
    const revision = addRevision(original, {
      data: { summary: "A whole is formed from disjoint parts." },
    });
    const changed = educationLocalizationInventory(
      fixture(original, revision, translation),
    );
    expect(changed.summary).toMatchObject({
      supportedOriginals: 1,
      present: 0,
      missing: 2,
      stale: 1,
    });
    expect(changed.sourceQueue[0]?.source).toEqual({
      id: original.id,
      revision: revision.revision,
    });
    expect(changed.staleQueue[0]).toMatchObject({
      translation: { id: translation.id, revision: 1 },
      currentOriginal: { id: original.id, revision: 2 },
      state: "SOURCE_REVIEW_REQUIRED",
    });
  });
  it("excludes retired originals and keeps substantive unsupported records visible", () => {
    const lesson = record(
      "learning-objective:lq-three",
      "learningObjective",
      { outcome: "Name two parts." },
      { origin: "authored" },
    );
    const result = educationLocalizationInventory(
      fixture({ ...original, state: "WITHDRAWN" }, translation, lesson),
    );
    expect(result.summary).toMatchObject({
      supportedOriginals: 0,
      excludedInactiveOriginals: 1,
      additionalContractGapOriginals: 1,
      inactive: 1,
      expected: 0,
    });
    expect(result.contractGaps[0]?.id).toBe(lesson.id);
  });
  it("requires exact source, copied risk and explicit feedback in new candidates", () => {
    expect(
      educationCandidateProblems(translation, original, () => undefined),
    ).toEqual([]);
    expect(
      educationCandidateProblems(
        {
          ...translation,
          risk: "high",
          data: { ...translation.data, body: original.data.summary },
        },
        original,
        () => undefined,
      ),
    ).toContain("RISK_CHANGED");
    const feedback = record(
      "answer-explanation:lq-three",
      "answerExplanation",
      {
        body: "Two parts form the whole.",
        feedback: {
          answer: "Two",
          keyIdea: "Parts",
          steps: ["Count the parts."],
        },
      },
      { origin: "authored" },
    );
    const incomplete = { ...translation, links: [ref("original", feedback)] };
    expect(
      educationCandidateProblems(incomplete, feedback, () => undefined),
    ).toContain("MISSING_FEEDBACK");
    const measured = { ...original, data: { summary: "A distance of 20 m." } };
    expect(
      educationCandidateProblems(
        {
          ...translation,
          data: { ...translation.data, body: "距離は 25 m です。" },
        },
        measured,
        () => undefined,
      ),
    ).toContain("PROSE_NUMERIC_FACT");
    expect(
      educationCandidateSignals(
        {
          ...translation,
          data: { ...translation.data, body: "A whole is made of parts." },
        },
        original,
      ),
    ).toContain("EXPECTED_SCRIPT_ABSENT");
    expect(educationCandidateSignals(translation, original)).toEqual([]);
  });
});
