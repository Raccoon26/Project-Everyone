import { canonical, sha256 } from "../packages/content-schema/src/canonical.ts";
import {
  identity,
  type ContentRecord,
  type Registry,
} from "../packages/content-schema/src/model.ts";
import {
  generatorDetails,
  normalizeLabel,
  questionDetails,
} from "../packages/content-schema/src/questions.ts";
import { prepareRule } from "../packages/assessment-engine/src/generate.ts";
import { hasInvalidFormula } from "../packages/learning-engine/src/blocks.ts";

export function questionSignature(record: ContentRecord) {
  const details = questionDetails.safeParse(record.data.practice).data;
  const labels =
    details?.choices?.map(({ text }) => text) ??
    (record.data.options as string[] | undefined) ??
    [];
  return sha256(
    canonical([
      record.origin,
      record.locale,
      record.scope,
      record.data.type,
      normalizeLabel(String(record.data.prompt)),
      labels.map(normalizeLabel).sort(),
      record.links
        .filter(({ role }) => role === "media" || role === "stimulus")
        .map(({ target }) => identity(target))
        .sort(),
    ]),
  );
}

export async function validateQuestionRegistration(registry: Registry) {
  const latest = new Map<string, Registry["records"][number]>();
  for (const record of registry.records) {
    if ((latest.get(record.id)?.revision ?? 0) < record.revision)
      latest.set(record.id, record);
  }
  const duplicates: { first: string; duplicate: string }[] = [];
  const signatures = new Map<string, string>();
  const counts = {
    authored: 0,
    fixture: 0,
    rules: 0,
    translations: 0,
    reviewed: 0,
    published: 0,
  };
  for (const record of latest.values()) {
    if (["WITHDRAWN", "ARCHIVED", "DEPRECATED"].includes(record.state))
      continue;
    if (
      record.kind === "translation" &&
      record.links.some(({ target }) => target.id.startsWith("question:"))
    ) {
      if (
        record.origin === "authored" &&
        ["APPROVED", "PUBLISHED"].includes(record.state)
      )
        counts.translations++;
    }
    if (record.kind === "questionGenerator") {
      const data = generatorDetails.parse(record.data);
      const links = (role: string) =>
        record.links
          .filter((item) => item.role === role)
          .map(({ target }) => target);
      await prepareRule({
        key: record,
        title: record.title,
        data,
        facets: {
          disciplines: record.disciplines,
          topics: links("topic"),
          courses: links("course"),
          units: links("unit"),
          curricula: links("curriculum"),
          exams: links("exam"),
          scope: record.scope,
          locale: record.locale,
          difficulty: data.difficulty,
          level: data.level,
          type: data.type,
        },
      });
      counts.rules++;
    }
    if (record.kind !== "question") continue;
    counts[record.origin === "authored" ? "authored" : "fixture"]++;
    if (
      record.origin === "authored" &&
      ["APPROVED", "PUBLISHED"].includes(record.state)
    )
      counts.reviewed++;
    if (record.origin === "authored" && record.state === "PUBLISHED")
      counts.published++;
    const prompt = String(record.data.prompt);
    if (record.data.format === "markdown" && hasInvalidFormula(prompt))
      throw new Error("Invalid question formula: " + identity(record));
    const signature = questionSignature(record);
    const previous = signatures.get(signature);
    if (previous)
      duplicates.push({ first: previous, duplicate: identity(record) });
    else signatures.set(signature, identity(record));
  }
  return { ...counts, duplicates };
}
