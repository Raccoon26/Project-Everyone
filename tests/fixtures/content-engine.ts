import type {
  ContentKey,
  ContentRecord,
  Registry,
} from "../../packages/content-schema/src/model.ts";
import { reviewTypes } from "../../packages/content-schema/src/model.ts";
import { fingerprint } from "../../packages/content-schema/src/canonical.ts";

export const day = "2026-01-01";
export function record(
  id: string,
  kind: ContentRecord["kind"],
  data: ContentRecord["data"],
  fields: Partial<ContentRecord> = {},
): ContentRecord {
  return {
    id,
    kind,
    data,
    title: "Synthetic fixture " + id,
    revision: 1,
    locale: "en",
    scope: { kind: "international" },
    purpose: "learning",
    origin: "test",
    author: "test-author",
    state: "DRAFT",
    risk: "standard",
    createdOn: day,
    changedOn: day,
    change: "initial",
    reason: "Fixture only",
    impact: "none",
    relearn: false,
    disciplines: [],
    links: [],
    ...fields,
  };
}
export function addRevision(
  base: ContentRecord,
  fields: Partial<ContentRecord> = {},
) {
  return {
    ...base,
    revision: base.revision + 1,
    previous: target(base),
    changedOn: "2026-02-01",
    change: "wording" as const,
    reason: "Synthetic revision",
    ...fields,
  };
}
export const target = ({ id, revision }: ContentKey): ContentKey => ({
  id,
  revision,
});
export const ref = (role: string, destination: ContentKey) => ({
  role,
  target: target(destination),
});
export const concept = record("concept:delta", "concept", {
  summary: "Synthetic concept",
});
export const unit = record(
  "unit:delta",
  "unit",
  { summary: "Synthetic unit" },
  { links: [ref("concept", concept)] },
);
export const topic = record(
  "topic:synthesis",
  "topic",
  { intro: "Fixture topic" },
  {
    purpose: "listing",
    slug: "synthesis",
    visibility: "listed",
    links: [ref("subject", { id: "discipline:23", revision: 1 })],
  },
);
export function registry(records: ContentRecord[] = []): Registry {
  return {
    schemaVersion: 2,
    records,
    locales: ["en", "ko", "ja", "fr", "mi"],
    countries: ["JP", "NZ"],
    subdivisions: [
      { code: "JP-13", parent: "JP" },
      { code: "NZ-AUK", parent: "NZ" },
    ],
    sources: [],
    licenses: [],
    rights: [],
    reviews: [],
    approvals: [],
    tombstones: [],
    replacements: [],
    aliases: [],
    migrations: [],
  };
}
export function reviewed(records: ContentRecord[], specialty = false) {
  const entries = records.map((entry) => ({
    ...entry,
    state: "APPROVED" as const,
  }));
  const result = registry(entries);
  result.licenses.push({
    id: "license:synthetic",
    name: "Synthetic license",
    status: "verified",
  });
  for (const [index, entry] of entries.entries()) {
    const rightsTarget = target(entry);
    const sourceId = "source:s-" + index;
    const stamp = fingerprint(entry);
    const on = entry.changedOn;
    result.sources.push({
      id: sourceId,
      target: rightsTarget,
      type: "official",
      title: "Synthetic source",
      author: "Fixture source",
      publisher: "Fixture press",
      locator: "https://example.invalid/source",
      publishedOn: day,
      accessedOn: day,
    });
    result.rights.push({
      id: "rights:s-" + index,
      target: rightsTarget,
      sourceId,
      licenseId: "license:synthetic",
      holder: "Synthetic holder",
      attribution: "Synthetic attribution",
      verified: true,
      education: true,
      modify: true,
      redistribute: true,
    });
    for (const type of reviewTypes) {
      if (type === "expert" && !specialty) continue;
      if (
        (type === "translation" || type === "terminology") &&
        entry.kind !== "translation"
      )
        continue;
      result.reviews.push({
        actor: type === "expert" ? "test-expert" : "test-reviewer",
        role: type === "expert" ? "expert" : "reviewer",
        origin: entry.origin,
        target: rightsTarget,
        fingerprint: stamp,
        type,
        on,
        evidence: "Synthetic evidence",
        outcome: "passed",
      });
    }
    result.approvals.push({
      actor: "test-publisher",
      role: "publisher",
      origin: entry.origin,
      target: rightsTarget,
      fingerprint: stamp,
      on,
      evidence: "Synthetic approval",
    });
  }
  return result;
}
export const testRelease = {
  id: "test-1",
  asOf: "2026-06-01",
  channel: "test",
} as const;
