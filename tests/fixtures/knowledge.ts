import type { ContentRecord } from "../../packages/content-schema/src/model.ts";
import { record, ref } from "./content-engine.ts";

export function knowledgeRecords(disciplines: ContentRecord[]) {
  const levels = Array.from({ length: 10 }, (_, level) =>
    record(
      "concept:knowledge-level-" + level,
      "concept",
      {
        summary:
          "Synthetic verification of prerequisite ordering across the ten levels.",
        level,
      },
      {
        title: "DEV12_SYNTHETIC Level " + level,
        disciplines:
          level === 0
            ? [disciplines[0]!.id, disciplines[2]!.id]
            : [disciplines[0]!.id],
      },
    ),
  );
  for (let i = 1; i < levels.length; i++)
    levels[i]!.links.push(ref("prerequisite", levels[i - 1]!));
  const applications = disciplines.map((item, index) =>
    record(
      "concept:knowledge-field-" + (index + 1),
      "concept",
      {
        summary: "Synthetic application with an independent learning record.",
        level: index % 10,
      },
      { title: item.title + " · DEV12_SYNTHETIC", disciplines: [item.id] },
    ),
  );
  const links = applications.map((item, index) =>
    record(
      "knowledge-relation:knowledge-field-" + (index + 1),
      "knowledgeRelation",
      {
        relation: "application",
        reason: "Synthetic application of the shared foundation.",
      },
      { links: [ref("from", levels[0]!), ref("to", item)] },
    ),
  );
  const qualifier = (
    suffix: string,
    extra: Record<string, unknown>,
    target: ContentRecord,
  ) =>
    record(
      "prerequisite:knowledge-" + suffix,
      "prerequisite",
      { reason: "Synthetic pathway option.", ...extra },
      { links: [ref("from", levels[9]!), ref("requires", target)] },
    );
  const framework = record(
    "level-framework:knowledge-review",
    "levelFramework",
    {
      code: "knowledge-review",
      system: "national",
      levels: [{ code: "first", label: "First year" }],
    },
  );
  const local = (country: "JP" | "NZ") => {
    const scope = { kind: "country", country } as const;
    const code = country.toLowerCase();
    const mapping = record(
      "curriculum-mapping:knowledge-" + code,
      "curriculumMapping",
      { levelCode: "first", order: 1 },
      {
        scope,
        links: [
          ref("framework", framework),
          ref("sequence", levels[country === "JP" ? 2 : 3]!),
        ],
      },
    );
    const curriculum = record(
      "curriculum:knowledge-" + code,
      "curriculum",
      { authority: "Synthetic review", year: 2026 },
      {
        scope,
        title: country + " · DEV12_SYNTHETIC",
        links: [ref("framework", framework), ref("mapping", mapping)],
      },
    );
    return [mapping, curriculum];
  };
  return [
    ...levels,
    ...applications,
    ...links,
    framework,
    ...local("JP"),
    ...local("NZ"),
    qualifier("or-a", { anyOf: "foundation-route" }, applications[4]!),
    qualifier("or-b", { anyOf: "foundation-route" }, applications[7]!),
    qualifier("optional", { requirement: "recommended" }, applications[10]!),
  ];
}
