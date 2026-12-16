import type { ContentRecord } from "../../packages/content-schema/src/model.ts";
import { addRevision, record, ref, target } from "./content-engine.ts";

const codes = ["KR", "JP", "NZ", "CA", "international"] as const;
const types = [
  "school",
  "entrance",
  "language",
  "university",
  "vocational",
  "professional",
  "practice",
];
export function educationRecords(
  disciplines: ContentRecord[],
  existing: ContentRecord[],
) {
  const locales = ["ko", "ja", "en", "fr", "en"];
  const objective = existing.find(
    ({ id }) => id === "learning-objective:count",
  );
  const shared = record(
    "concept:dev18-shared",
    "concept",
    { summary: "Synthetic comparison baseline", level: 3 },
    { title: "Shared synthetic concept" },
  );
  const framework = record("level-framework:dev18", "levelFramework", {
    code: "regional-review",
    system: "other",
    levels: ["stage-a", "stage-b", "stage-c"].map((code) => ({
      code,
      label: code,
    })),
  });
  const output = [shared, framework];
  const concepts = disciplines.map((subject, i) =>
    record(
      `concept:dev18-field-${i + 1}`,
      "concept",
      { summary: "Synthetic depth case", level: i % 10 },
      {
        title: subject.title + " · synthetic concept",
        disciplines: [subject.id],
        links: [ref("prerequisite", shared)],
      },
    ),
  );
  output.push(...concepts);
  const editions = codes.flatMap((code, i) => {
    const scope: ContentRecord["scope"] =
      code === "international"
        ? { kind: "international" }
        : code === "CA"
          ? { kind: "subdivision", country: code, subdivision: "CA-QC" }
          : { kind: "country", country: code };
    const locale = locales[i]!;
    const make = (n: number) => {
      const mappings = disciplines.flatMap((subject, j) => {
        if (j % codes.length !== i || (n === 1 && j === i + codes.length))
          return [];
        const relation = [
          "one-to-one",
          "partial",
          "none",
          "pending",
          "many-to-one",
          "one-to-many",
        ][j % 6]!;
        const alignment = {
          relation,
          subject: subject.title,
          depth: n === 1 ? "Foundation" : "Application",
          basis: "Synthetic learning-objective coverage",
          limitations: "Fixture only; no cross-country equivalence",
          review: relation === "pending" ? "pending" : "reviewed",
          levels:
            relation === "none" || relation === "pending"
              ? []
              : relation === "one-to-many"
                ? [2, 3]
                : [j % 10],
          localStages:
            relation === "many-to-one" ? ["stage-a", "stage-b"] : ["stage-a"],
        };
        const counting =
          j === 0
            ? existing.find(
                ({ id, revision }) => id === "unit:counting" && revision === n,
              )
            : undefined;
        return [
          record(
            `curriculum-mapping:dev18-${code.toLowerCase()}-${n}-${j}`,
            "curriculumMapping",
            {
              levelCode: "stage-a",
              order: n === 1 ? j + 1 : disciplines.length - j,
              alignment,
            },
            {
              locale,
              scope,
              disciplines: [subject.id],
              links: [
                ref("framework", framework),
                ref("sequence", shared),
                ref("sequence", concepts[j]!),
                ...(counting ? [ref("sequence", counting)] : []),
                ...(counting && objective ? [ref("objective", objective)] : []),
              ],
            },
          ),
        ];
      });
      output.push(...mappings);
      return {
        authority: "Synthetic curriculum review",
        year: n === 1 ? 2025 : 2026,
        education: {
          institution: "Synthetic institute",
          stage: i === 3 ? "vocational" : "school",
          assessment:
            n === 1
              ? "Written explanation"
              : "Written explanation and portfolio",
          period: {
            effectiveOn:
              n === 1 ? "2025-01-01" : i === 2 ? "2027-01-01" : "2026-04-01",
            ...(n === 1 ? { endsBefore: "2026-04-01" } : {}),
            reviewedOn: "2026-02-01",
            review: "reviewed",
            sourceVersion: n === 1 ? "Fixture edition A" : "Fixture edition B",
          },
        },
        mappings,
      };
    };
    const first = make(1);
    const id = "curriculum:dev18-" + code.toLowerCase();
    const a = record(
      id,
      "curriculum",
      {
        authority: first.authority,
        year: first.year,
        education: first.education,
      },
      {
        scope,
        locale,
        title: `${code} synthetic curriculum 2025`,
        links: [
          ref("framework", framework),
          ...first.mappings.map((item) => ref("mapping", item)),
        ],
      },
    );
    const second = make(2);
    const b = addRevision(a, {
      title: `${code} synthetic curriculum 2026`,
      change: "curriculum-revision",
      data: {
        authority: second.authority,
        year: second.year,
        education: second.education,
      },
      links: [
        ref("framework", framework),
        ...second.mappings.map((item) => ref("mapping", item)),
      ],
    });
    return [a, b];
  });
  output.push(...editions);
  const japanese = editions[3]!;
  output.push(
    record(
      "translation:dev18-jp-ko",
      "translation",
      {
        translatedTitle: "일본 합성 교육과정 2026",
        body: "검토용 합성 번역",
        terminology: ["교육과정"],
      },
      {
        locale: "ko",
        scope: japanese.scope,
        links: [ref("original", japanese)],
      },
    ),
  );
  const questions = [
    "dev08-1",
    "dev08-2",
    "dev08-3",
    "dev08-7",
    "dev08-16",
  ].flatMap((suffix) =>
    existing.filter(({ id }) => id === "question:" + suffix),
  );
  const question = questions[0];
  if (!question) return output;
  const frameworkExam = record(
    "exam-framework:dev18",
    "examFramework",
    { authority: "Synthetic assessment board", code: "practice-v1" },
    { links: [ref("levelFramework", framework)] },
  );
  const assessment = record(
    "assessment:dev18",
    "assessment",
    { version: 1, instructions: "Synthetic timed assessment" },
    { links: questions.map((item) => ref("question", item)) },
  );
  output.push(frameworkExam, assessment);
  for (const [i, type] of types.entries()) {
    const curriculum = editions[(i % 3) * 2 + 1]!;
    const make = (n: number) => ({
      durationMinutes: n === 1 ? 30 : 40,
      period: `Synthetic ${2025 + n}`,
      education: {
        authority: "Synthetic assessment board",
        type,
        year: 2025 + n,
        stage: "stage-a",
        origin: "independent-practice",
        policy: "practice",
        period: {
          effectiveOn: "2026-01-01",
          reviewedOn: "2026-02-01",
          review: "reviewed",
          sourceVersion: `Practice plan ${n}`,
        },
        sections: [
          {
            name: "Practice",
            formats:
              i % 2 ? ["choice", "multiple", "short"] : ["numeric", "essay"],
            minutes: n === 1 ? 30 : 40,
            points: n === 1 ? 20 : 25,
            partialCredit: i % 2 === 1,
          },
        ],
      },
    });
    const exam = record(`exam:dev18-${type}`, "exam", make(1), {
      scope: curriculum.scope,
      locale: curriculum.locale,
      title: `Synthetic ${type} examination`,
      links: [
        ref("framework", frameworkExam),
        ref("assessment", assessment),
        ref("curriculum", curriculum),
        ref("concept", shared),
      ],
    });
    const newer = addRevision(exam, {
      data: make(2),
      links: exam.links.slice(),
    });
    if (type === "practice")
      for (const [index, item] of questions.entries()) {
        const key = item.links.find(({ role }) => role === "grading")!.target;
        const policy = existing.find(({ id }) => id === key.id)!;
        for (const edition of [exam, newer]) {
          const bound = record(
            `grading-contract:dev18-practice-${index + 1}-${edition.revision}`,
            "gradingContract",
            {
              ...policy.data,
              policy: {
                ...(policy.data.policy as Record<string, unknown>),
                exam: target(edition),
                curriculum: target(curriculum),
                year: curriculum.data.year,
                maximum: edition.revision === 1 ? 4 : 5,
                reveal: "submitted",
              },
            },
            {
              scope: edition.scope,
              links: [
                ...policy.links.filter(({ role }) => role === "rubric"),
                ref("exam", edition),
                ref("curriculum", curriculum),
              ],
            },
          );
          edition.links.push(ref("policy", bound));
          item.links.push(ref("gradingAlternative", bound));
          output.push(bound);
        }
      }
    output.push(exam, newer);
  }
  return output;
}
