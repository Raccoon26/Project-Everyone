import type { z } from "zod";
import type {
  curriculumDetails,
  examDetails,
  levelAlignment,
} from "./curriculum.ts";
import type { ContentKey } from "./model.ts";
import type { PublicRecord } from "./publication.ts";

export type EducationKind = "curriculum" | "exam";
export const editionKey = ({ id, revision }: ContentKey) => `${id}@${revision}`;
export type Labelled = ContentKey & { title: string; locale: string };
export type Scope = PublicRecord["scope"];
export const territory = (scope: Scope) =>
  scope.kind === "international"
    ? "international"
    : scope.kind === "country"
      ? scope.country
      : scope.subdivision;
export type Edition = Labelled & {
  kind: EducationKind;
  scope: Scope;
  authority: string;
  year: number;
  disciplines: string[];
  curriculum?: z.infer<typeof curriculumDetails>;
  exam?: z.infer<typeof examDetails> & { duration: number; questions: number };
  sources: PublicRecord["sources"];
  translations: Labelled[];
  curricula: Labelled[];
  examConcepts?: Array<Labelled & { level?: number }>;
  policies: ContentKey[];
  relatedEditions: Labelled[];
  mappings: Array<{
    stage: string;
    order: number;
    alignment?: z.infer<typeof levelAlignment>;
    sequence: Array<
      Labelled & { kind: "unit" | "concept"; prerequisites: Labelled[] }
    >;
    objectives: Labelled[];
  }>;
};
export type EducationLocator = { sha256: string; bytes: number };
export type EducationList = Array<{
  label: Labelled;
  detail: EducationLocator;
  year: number;
  stage: string;
  subjects: string[];
  levels: number[];
}>;
export type EducationIndex = Record<
  EducationKind,
  Record<string, EducationLocator[]>
>;
export const educationAsset = ({ sha256 }: EducationLocator) =>
  `/education-data/${sha256}.json`;

export function editionAddress(
  kind: EducationKind,
  scope: string,
  page: number,
  key: ContentKey,
) {
  return `/${kind === "exam" ? "exams" : "curricula"}/?${new URLSearchParams({ territory: scope, page: String(page), edition: editionKey(key) })}`;
}

export function compareEditions(left: Edition, right: Edition) {
  if (!left.mappings.length || !right.mappings.length) return null;
  const describe = (edition: Edition) => {
    const positions = new Map<
      string,
      {
        row: Edition["mappings"][number]["sequence"][number];
        positions: string[];
      }
    >();
    for (const mapping of edition.mappings)
      for (const [index, row] of mapping.sequence.entries()) {
        const slot = positions.get(row.id) ?? { row, positions: [] };
        slot.positions.push(
          `${mapping.stage} · ${mapping.order}.${index + 1} · ${row.revision}`,
        );
        positions.set(row.id, slot);
      }
    return positions;
  };
  const a = describe(left),
    b = describe(right);
  return [...new Set([...a.keys(), ...b.keys()])].map((id) => ({
    left: a.get(id),
    right: b.get(id),
  }));
}
