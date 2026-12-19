import {
  canonical,
  fingerprint,
  sha256,
} from "../../packages/content-schema/src/canonical.ts";
import {
  identity,
  type ContentRecord,
  type Registry,
} from "../../packages/content-schema/src/model.ts";
import { normalizeLabel } from "../../packages/content-schema/src/questions.ts";
import type { ListQuery } from "../../packages/content-schema/src/editorial.ts";

export function numericQuestionShape(row: ContentRecord) {
  return sha256(
    canonical([
      row.locale,
      row.disciplines.slice().sort(),
      row.data.type,
      normalizeLabel(String(row.data.prompt)).replace(/\p{N}+/gu, "#"),
    ]),
  );
}

function matches(row: ContentRecord, query?: ListQuery) {
  if (!query) return true;
  const { kind, state, locale, discipline, territory, level, curriculum, q } =
    query;
  const region = row.scope;
  const actualLevel =
    row.data.level ??
    (row.data.practice as { level?: unknown } | undefined)?.level;
  return (
    (!kind || row.kind === kind) &&
    (!state || row.state === state) &&
    (!locale || row.locale === locale) &&
    (!discipline || row.disciplines.includes(discipline)) &&
    (!territory ||
      (region.kind !== "international" &&
        (region.country === territory ||
          (region.kind === "subdivision" &&
            region.subdivision === territory)))) &&
    (level === undefined || actualLevel === level) &&
    (!curriculum ||
      row.links.some(
        (link) =>
          link.role === "curriculum" && identity(link.target) === curriculum,
      )) &&
    (!q ||
      row.title.toLowerCase().includes(q.toLowerCase()) ||
      row.id.includes(q))
  );
}

export function editorialStatistics(
  registry: Registry,
  visible: ReadonlySet<string>,
  now: string,
  query?: ListQuery,
) {
  const latest = new Map<string, ContentRecord>();
  for (const row of registry.records)
    if ((latest.get(row.id)?.revision ?? 0) < row.revision)
      latest.set(row.id, row);
  const sources = new Set(registry.sources.map((row) => identity(row.target)));
  const licenses = new Set(
    registry.licenses
      .filter((row) => row.status === "verified")
      .map((row) => row.id),
  );
  const rights = new Set(
    registry.rights
      .filter(
        (row) =>
          row.verified &&
          row.education &&
          row.redistribute &&
          licenses.has(row.licenseId),
      )
      .map((row) => identity(row.target)),
  );
  const passing = new Map<string, Set<string>>();
  const asOf = now.slice(0, 10);
  for (const review of registry.reviews)
    if (review.outcome === "passed" && review.on <= asOf) {
      const key = identity(review.target) + ":" + review.fingerprint;
      const types = passing.get(key) ?? new Set<string>();
      types.add(review.type);
      passing.set(key, types);
    }
  const currentApproval = new Set(
    registry.approvals
      .filter(
        (row) =>
          row.on <= asOf && (!row.expiresBefore || row.expiresBefore > asOf),
      )
      .map((row) => identity(row.target) + ":" + row.fingerprint),
  );
  const summary = {
    authored: {
      records: 0,
      questionIdentities: 0,
      questionRevisions: 0,
      translations: 0,
      rules: 0,
      examples: 0,
      experiments: 0,
      storedVariants: 0,
      reviewedRevisions: 0,
      approvedRevisions: 0,
      publishedRevisions: 0,
      activeLocalRevisions: 0,
      candidateIndependentQuestions: 0,
    },
    synthetic: { records: 0, visibleLocal: 0 },
    states: {} as Record<string, number>,
    missingSources: 0,
    missingRights: 0,
    staleTranslations: 0,
    translationStatus: { needsReview: 0, reviewed: 0 },
    duplicates: [] as { first: string; candidate: string }[],
    duplicateCandidateCount: 0,
  };
  const themes = new Map<string, string>();
  for (const row of registry.records) {
    if (!matches(row, query)) continue;
    const key = identity(row);
    summary.states[row.state] = (summary.states[row.state] ?? 0) + 1;
    if (row.purpose === "learning") {
      if (!sources.has(key)) summary.missingSources++;
      if (!rights.has(key)) summary.missingRights++;
    }
    const original =
      row.kind === "translation" &&
      row.links.find((link) => link.role === "original")?.target;
    const stale =
      original && (latest.get(original.id)?.revision ?? 0) > original.revision;
    if (stale) summary.staleTranslations++;
    if (row.origin === "test") {
      summary.synthetic.records++;
      if (visible.has(key)) summary.synthetic.visibleLocal++;
      continue;
    }
    const authored = summary.authored;
    authored.records++;
    if (visible.has(key)) authored.activeLocalRevisions++;
    if (row.state === "PUBLISHED") authored.publishedRevisions++;
    const signedKey = key + ":" + fingerprint(row);
    const reviews = passing.get(signedKey);
    const required = ["accuracy", "sources", "rights", "accessibility", "risk"];
    if (row.risk === "high") required.push("expert");
    if (row.kind === "translation") {
      required.push("translation", "terminology");
      if (
        !stale &&
        ["APPROVED", "PUBLISHED"].includes(row.state) &&
        reviews?.has("translation") &&
        reviews.has("terminology")
      )
        summary.translationStatus.reviewed++;
      else summary.translationStatus.needsReview++;
    }
    if (["APPROVED", "PUBLISHED"].includes(row.state)) {
      if (currentApproval.has(signedKey)) authored.approvedRevisions++;
      if (required.every((type) => reviews?.has(type)))
        authored.reviewedRevisions++;
    }
    if (row.kind === "question") authored.questionRevisions++;
    if (
      latest.get(row.id) !== row ||
      ["WITHDRAWN", "ARCHIVED", "DEPRECATED"].includes(row.state)
    )
      continue;
    if (row.kind === "question") {
      authored.questionIdentities++;
      const shape = numericQuestionShape(row);
      const old = themes.get(shape);
      if (old) {
        summary.duplicateCandidateCount++;
        if (summary.duplicates.length < 50)
          summary.duplicates.push({ first: old, candidate: key });
      } else themes.set(shape, key);
    }
    if (row.kind === "translation") authored.translations++;
    if (row.kind === "questionGenerator") authored.rules++;
    if (row.kind === "example") authored.examples++;
    if (row.kind === "experiment") authored.experiments++;
  }
  summary.authored.candidateIndependentQuestions = themes.size;
  return { asOf: now, filters: query, ...summary };
}
