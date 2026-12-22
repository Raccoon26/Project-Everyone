import { hasInvalidFormula } from "../../learning-engine/src/blocks.ts";
import {
  identity,
  releaseSchema,
  type ContentKey,
  type ContentRecord,
  type Registry,
} from "./model.ts";
import { fingerprint, order } from "./canonical.ts";
import {
  ContentError,
  contentIssue,
  indexRecords,
  regionalDates,
} from "./validation.ts";

export type PublicRecord = Pick<
  ContentRecord,
  | "id"
  | "revision"
  | "kind"
  | "title"
  | "locale"
  | "scope"
  | "targetLocale"
  | "supportLocale"
  | "changedOn"
  | "change"
  | "impact"
  | "relearn"
  | "disciplines"
  | "links"
  | "data"
> & {
  fingerprint: string;
  sources: Array<{
    title: string;
    author: string;
    publisher: string;
    locator: string;
    license: string;
    attribution: string;
    publishedOn?: string;
    accessedOn?: string;
  }>;
};

const publishable = (entry: ContentRecord) =>
  entry.purpose === "learning" &&
  ["APPROVED", "PUBLISHED"].includes(entry.state);
const regulatory = new Set(["law", "medicine", "tax", "finance"]);
const highRiskDisciplines = new Set([
  "discipline:16",
  "discipline:17",
  "discipline:tax",
  "discipline:finance",
]);

export function highRiskKeys(registry: Registry) {
  const highIds = new Set(
    registry.records
      .filter(
        (record) =>
          record.risk === "high" ||
          (record.kind === "regionalContent" &&
            regulatory.has(String(record.data.domain))) ||
          highRiskDisciplines.has(record.id) ||
          record.disciplines.some((id) => highRiskDisciplines.has(id)),
      )
      .map(({ id }) => id),
  );
  const dependents = new Map<string, Set<string>>();
  for (const record of registry.records) {
    for (const { target } of record.links) {
      const group = dependents.get(target.id) ?? new Set<string>();
      group.add(record.id);
      dependents.set(target.id, group);
    }
  }
  const queue = [...highIds];
  for (let position = 0; position < queue.length; position++) {
    for (const id of dependents.get(queue[position]!) ?? []) {
      if (!highIds.has(id)) {
        highIds.add(id);
        queue.push(id);
      }
    }
  }
  return highIds;
}

export type PublicationAuthority = (
  actor: string,
  role: "reviewer" | "expert" | "publisher",
) => boolean;

export function publication(
  registry: Registry,
  input: unknown,
  authorized?: PublicationAuthority,
) {
  const release = releaseSchema.parse(input);
  const issues: ReturnType<typeof contentIssue>[] = [];
  const block = (
    code: string,
    field: string,
    hint: string,
    target: ContentKey,
  ) => issues.push(contentIssue(code, field, hint, target));
  const { exact } = indexRecords(registry.records);
  const expectedOrigin = release.channel === "public" ? "authored" : "test";
  const requested =
    release.members ??
    registry.records
      .filter((entry) => publishable(entry) && entry.origin === expectedOrigin)
      .map(({ id, revision }) => ({ id, revision }));
  const withdrawn = new Set(
    registry.tombstones.map((item) =>
      item.revision === undefined
        ? item.id
        : identity({ id: item.id, revision: item.revision }),
    ),
  );
  const selected = new Set<string>();
  const provisions = group(registry.sources, (entry) => identity(entry.target));
  const rightsByKey = group(registry.rights, (entry) => identity(entry.target));
  const reviews = group(registry.reviews, (entry) => identity(entry.target));
  const approvals = group(registry.approvals, (entry) =>
    identity(entry.target),
  );
  const licenses = new Map(
    registry.licenses.map((license) => [license.id, license]),
  );
  const highRisk = highRiskKeys(registry);
  const result: PublicRecord[] = [];

  for (const target of requested) {
    const k = identity(target);
    if (selected.has(k)) {
      block(
        "DUPLICATE_RELEASE_MEMBER",
        "members",
        "Select each revision once",
        target,
      );
      continue;
    }
    selected.add(k);
    const record = exact.get(k);
    if (
      !record ||
      !publishable(record) ||
      withdrawn.has(k) ||
      withdrawn.has(record.id)
    ) {
      block(
        "NOT_PUBLISHABLE",
        "state",
        "Select an approved or published live learning revision",
        target,
      );
      continue;
    }
    if (record.origin !== expectedOrigin) {
      block(
        "WRONG_CHANNEL",
        "origin",
        "Test records stay in the test channel",
        target,
      );
      continue;
    }
    if (
      release.channel === "public" &&
      record.data.format === "markdown" &&
      typeof record.data.body === "string" &&
      hasInvalidFormula(record.data.body)
    ) {
      block(
        "INVALID_FORMULA",
        "data.body",
        "Fix invalid or unsupported formula before publication",
        target,
      );
    }
    if (record.changedOn > release.asOf)
      block(
        "FUTURE_REVISION",
        "changedOn",
        "Set a release date after the target revision",
        target,
      );
    if (release.channel === "public" && !authorized) {
      block(
        "AUTHORITY_UNCONFIGURED",
        "approvals",
        "Connect trusted reviewer authorization before releasing learning materials",
        target,
      );
      continue;
    }
    const hash = fingerprint(record);
    const validReviews = (reviews.get(k) ?? []).filter(
      (entry) =>
        entry.origin === expectedOrigin &&
        entry.fingerprint === hash &&
        entry.on >= record.changedOn &&
        entry.on <= release.asOf &&
        (release.channel === "test" ||
          ((entry.role === "reviewer" || entry.role === "expert") &&
            authorized?.(entry.actor, entry.role))),
    );
    const latest = new Map<string, (typeof validReviews)[number]>();
    for (const entry of validReviews) {
      const previous = latest.get(entry.type);
      if (
        !previous ||
        entry.on > previous.on ||
        (entry.on === previous.on && entry.outcome === "changes-required")
      )
        latest.set(entry.type, entry);
    }
    const required = ["accuracy", "sources", "rights", "accessibility", "risk"];
    if (record.kind === "translation")
      required.push("translation", "terminology");
    if (highRisk.has(record.id)) required.push("expert");
    for (const type of required) {
      const review = latest.get(type);
      if (
        review?.outcome !== "passed" ||
        (type === "expert" && review.role !== "expert")
      ) {
        block(
          type === "expert" ? "EXPERT_REVIEW" : "REVIEW_MISSING",
          "reviews." + type,
          "Record a passing review of the current fingerprint",
          target,
        );
      }
    }
    const signed = (approvals.get(k) ?? []).some(
      (entry) =>
        entry.origin === expectedOrigin &&
        entry.role === "publisher" &&
        entry.fingerprint === hash &&
        (release.channel === "test" ||
          authorized?.(entry.actor, "publisher")) &&
        entry.on >= record.changedOn &&
        entry.on <= release.asOf &&
        (!entry.expiresBefore || release.asOf < entry.expiresBefore) &&
        !validReviews.some((review) => review.actor === entry.actor) &&
        required.every(
          (type) => latest.get(type)?.on && latest.get(type)!.on <= entry.on,
        ),
    );
    if (!signed)
      block(
        "APPROVAL_MISSING",
        "approvals",
        "Use independent current approval after required reviews",
        target,
      );

    const sourceItems = provisions.get(k) ?? [];
    if (
      (record.kind === "curriculum" || record.kind === "exam") &&
      record.data.education
    ) {
      const education = record.data.education as {
        period: { reviewedOn: string; review: string };
        origin?: string;
      };
      if (
        education.period.reviewedOn > release.asOf ||
        (release.channel === "public" && education.period.review !== "reviewed")
      )
        block(
          "EDUCATION_REVIEW",
          "data.education.period",
          "Review the exact jurisdictional edition before release",
          target,
        );
      if (
        education.origin !== "independent-practice" &&
        !sourceItems.some(
          ({ type, locator }) =>
            type === "official" && locator.startsWith("https://"),
        )
      )
        block(
          "EDUCATION_OFFICIAL_SOURCE",
          "sources",
          "Attach the official publication to this exact edition",
          target,
        );
    }
    if (!sourceItems.length)
      block(
        "SOURCE_MISSING",
        "sources",
        "Cite at least one source tied to the exact revision",
        target,
      );
    if (record.kind === "regionalContent") {
      const value = regionalDates(record);
      if (release.asOf >= value.reviewBy || release.asOf < value.reviewedOn)
        block(
          "REVIEW_EXPIRED",
          "data.dates.reviewBy",
          "Renew regional review before release",
          target,
        );
      if (
        regulatory.has(String(record.data.domain)) &&
        !sourceItems.some(
          (entry) =>
            entry.type === "official" && entry.locator.startsWith("https://"),
        )
      ) {
        block(
          "OFFICIAL_SOURCE",
          "sources",
          "Add the authoritative regional source URL",
          target,
        );
      }
    }
    const grants = group(rightsByKey.get(k) ?? [], (entry) => entry.sourceId);
    const citations = sourceItems.flatMap((source) => {
      if (source.accessedOn > release.asOf)
        block(
          "SOURCE_DATE",
          "sources",
          "Use sources accessed on or before release",
          target,
        );
      const validGrant = (grants.get(source.id) ?? []).find(
        (item) =>
          item.verified &&
          item.education &&
          item.redistribute &&
          licenses.get(item.licenseId)?.status === "verified",
      );
      const license = validGrant && licenses.get(validGrant.licenseId);
      if (!validGrant || !license) {
        block(
          "RIGHTS_MISSING",
          "rights",
          "Verify educational use and redistribution for every source",
          target,
        );
        return [];
      }
      return [
        {
          title: source.title,
          author: source.author,
          publisher: source.publisher,
          locator: source.locator,
          ...((record.kind === "curriculum" || record.kind === "exam") &&
          record.data.education
            ? { publishedOn: source.publishedOn, accessedOn: source.accessedOn }
            : {}),
          license: license.name,
          attribution: validGrant.attribution,
        },
      ];
    });

    const {
      id,
      revision,
      kind,
      title,
      locale,
      scope,
      targetLocale,
      supportLocale,
      changedOn,
      change,
      impact,
      relearn,
      disciplines,
      links,
      data,
    } = record;
    // The foundation catalogue owns listed subject identities. For courses
    // whose exact subject is that listed primary discipline, the existing
    // discipline field carries the same public identity without turning the
    // draft navigation listing into an approved learning record.
    const learningLinks = links.filter(({ role, target }) => {
      if (
        kind !== "course" ||
        role !== "subject" ||
        target.revision !== 1 ||
        target.id !== disciplines[0]
      )
        return true;
      const subject = exact.get(identity(target));
      return !(
        subject?.kind === "discipline" &&
        subject.purpose === "listing" &&
        subject.visibility === "listed" &&
        subject.origin === expectedOrigin &&
        !withdrawn.has(target.id) &&
        !withdrawn.has(identity(target))
      );
    });
    result.push({
      id,
      revision,
      kind,
      title,
      locale,
      scope,
      targetLocale,
      supportLocale,
      changedOn,
      change,
      impact,
      relearn,
      disciplines,
      links: learningLinks,
      data,
      fingerprint: hash,
      sources: citations,
    });
  }
  // Validate closure against the actual candidate set, not just against the editorial registry.
  const publicKeys = new Set(result.map(identity));
  for (const item of result) {
    for (const link of item.links) {
      if (!publicKeys.has(identity(link.target)))
        block(
          "PRIVATE_REFERENCE",
          "links." + link.role,
          "Include the approved exact target or remove the link",
          item,
        );
    }
    for (const id of item.disciplines) {
      const discipline = exact.get(id + "@1");
      if (
        !discipline ||
        withdrawn.has(id) ||
        withdrawn.has(id + "@1") ||
        !(
          publicKeys.has(id + "@1") ||
          (discipline.purpose === "listing" &&
            discipline.origin === expectedOrigin &&
            discipline.visibility === "listed")
        )
      ) {
        block(
          "PRIVATE_REFERENCE",
          "disciplines",
          "Link a public discipline identity",
          item,
        );
      }
    }
  }
  if (issues.length) throw new ContentError(issues);
  return {
    release,
    records: result.sort(
      (a, b) => order(a.id, b.id) || a.revision - b.revision,
    ),
  };
}

function group<T>(items: T[], field: (item: T) => string) {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const key = field(item);
    const values = map.get(key) ?? [];
    values.push(item);
    map.set(key, values);
  }
  return map;
}
