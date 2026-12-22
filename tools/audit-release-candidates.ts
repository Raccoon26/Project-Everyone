import { mkdir, writeFile } from "node:fs/promises";
import { resolve, join, sep } from "node:path";
import { readEditorialRegistry } from "./authorized-content.ts";
import {
  fingerprint,
  sha256,
  canonical,
} from "../packages/content-schema/src/canonical.ts";
import {
  identity,
  type ContentRecord,
} from "../packages/content-schema/src/model.ts";
import { highRiskKeys } from "../packages/content-schema/src/publication.ts";
import { indexRecords } from "../packages/content-schema/src/validation.ts";
import { publicEligibility } from "../infrastructure/editorial/workspace.ts";

const root = resolve(import.meta.dirname, "..");
const out = resolve(root, ".content-store/dev32");
if (!out.startsWith(root + sep))
  throw new Error("Use a private project directory");
await mkdir(out, { recursive: true });
const registry = await readEditorialRegistry(
  join(root, ".content-store/dev20-authoring/editorial.sqlite"),
);
const { history } = indexRecords(registry.records);
const current = new Set(
  [...history.values()].map((rows) => identity(rows.at(-1)!)),
);
const risk = highRiskKeys(registry),
  eligible = publicEligibility(registry);
const group = <T extends { target: { id: string; revision: number } }>(
  rows: T[],
) => {
  const grouped = new Map<string, T[]>();
  for (const row of rows) {
    const key = identity(row.target),
      items = grouped.get(key) ?? [];
    items.push(row);
    grouped.set(key, items);
  }
  return grouped;
};
const sources = group(registry.sources),
  rights = group(registry.rights),
  reviews = group(registry.reviews),
  approvals = group(registry.approvals);
const licenses = new Map(registry.licenses.map((row) => [row.id, row]));
const entries = registry.records
  .filter((row) => row.origin === "authored" && row.purpose === "learning")
  .map((row) => {
    const key = identity(row),
      hash = fingerprint(row),
      sourceRows = sources.get(key) ?? [],
      grants = rights.get(key) ?? [];
    const required = [
      "accuracy",
      "sources",
      "rights",
      "accessibility",
      "risk",
      ...(row.kind === "translation" ? ["translation", "terminology"] : []),
      ...(risk.has(row.id) ? ["expert"] : []),
    ];
    return {
      id: row.id,
      revision: row.revision,
      kind: row.kind,
      latest: current.has(key),
      fingerprint: hash,
      state: row.state,
      scope: row.scope,
      locale: row.locale,
      disciplines: row.disciplines,
      level:
        row.data.level ??
        (row.data.practice as { level?: unknown } | undefined)?.level ??
        null,
      highRisk: risk.has(row.id),
      directQuestionRisk:
        row.kind === "question" &&
        (row.risk === "high" ||
          row.disciplines.some((id) =>
            [
              "discipline:16",
              "discipline:17",
              "discipline:tax",
              "discipline:finance",
            ].includes(id),
          )),
      unrestricted: eligible(row),
      dependencies: row.links.map(({ role, target }) => ({ role, target })),
      sources: sourceRows.map((s) => ({
        id: s.id,
        locator: s.locator,
        type: s.type,
        rights: grants
          .filter((g) => g.sourceId === s.id)
          .map((g) => ({
            verified: g.verified,
            education: g.education,
            redistribute: g.redistribute,
            licenseId: g.licenseId,
            licenseStatus: licenses.get(g.licenseId)?.status,
          })),
      })),
      rightsComplete:
        sourceRows.length > 0 &&
        sourceRows.every((s) =>
          grants.some(
            (g) =>
              g.sourceId === s.id &&
              g.verified &&
              g.education &&
              g.redistribute &&
              licenses.get(g.licenseId)?.status === "verified",
          ),
        ),
      requiredReviews: required,
      exactReviewRecords: (reviews.get(key) ?? [])
        .filter((r) => r.fingerprint === hash)
        .map(({ type, role, outcome, on }) => ({ type, role, outcome, on })),
      exactApprovalRecords: (approvals.get(key) ?? [])
        .filter((r) => r.fingerprint === hash)
        .map(({ role, on, expiresBefore }) => ({ role, on, expiresBefore })),
      status: risk.has(row.id)
        ? "EXPERT_REVIEW_REQUIRED"
        : "INDEPENDENT_REVIEW_REQUIRED",
    };
  });
const latest = entries.filter((row) => row.latest);
const counts = (rows: { kind: ContentRecord["kind"] }[]) =>
  Object.fromEntries(
    [...new Set(rows.map((r) => r.kind))]
      .sort()
      .map((kind) => [kind, rows.filter((r) => r.kind === kind).length]),
  );
const questions = latest.filter((row) => row.kind === "question");
// No verified role roster exists at this stage. Record observed approvals
// separately, without claiming a release decision or changing the registry.
const summary = {
  schemaVersion: 1,
  stage: "DEV-32",
  registryExact: registry.records.length,
  registryDigest: sha256(canonical(registry)),
  authoredLearningExact: entries.length,
  authoredLearningLatest: latest.length,
  latestByKind: counts(latest),
  independentQuestions: questions.length,
  generalQuestions: questions.filter((row) => !row.directQuestionRisk).length,
  expertQuestions: questions.filter((row) => row.directQuestionRisk).length,
  dependencyExpertQuestions: questions.filter(
    (row) => row.highRisk && !row.directQuestionRisk,
  ).length,
  expertiseGateQuestions: questions.filter((row) => row.highRisk).length,
  generalWithoutExpertReferences: questions.filter((row) => !row.highRisk)
    .length,
  rightsPendingExact: entries.filter((row) => !row.rightsComplete).length,
  rightsPendingLatest: latest.filter((row) => !row.rightsComplete).length,
  highRiskLatest: latest.filter((row) => row.highRisk).length,
  verifiedRightsRecords: registry.rights.filter((row) => row.verified).length,
  actualReviewRecords: registry.reviews.length,
  actualApprovalRecords: registry.approvals.length,
  independentlyAuthorizedPublic: 0,
  sourceCount: registry.sources.length,
  uniqueSourceLocators: new Set(registry.sources.map((row) => row.locator))
    .size,
  byDiscipline: Array.from(
    { length: 22 },
    (_, i) => `discipline:${String(i + 1).padStart(2, "0")}`,
  ).map((id) => ({
    id,
    questions: questions.filter((row) => row.disciplines.includes(id)).length,
    general: questions.filter(
      (row) => row.disciplines.includes(id) && !row.directQuestionRisk,
    ).length,
  })),
  priority: ["course:addition-number-bonds", "course:motion-distance-time"],
  reason:
    "Previously exercised exact actual learning paths; independent review, rights and approval must cover every linked revision before release.",
};
await writeFile(
  join(out, "exact-approval-ledger.json"),
  JSON.stringify({ summary, entries }, null, 2),
);
await writeFile(
  join(out, "approval-summary.json"),
  JSON.stringify(summary, null, 2),
);
console.log(JSON.stringify(summary, null, 2));
