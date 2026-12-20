import type { ZodIssue } from "zod";
import { examDetails } from "./curriculum.ts";
import {
  questionDetails,
  questionInputProblem,
  type QuestionType,
} from "./questions.ts";
import {
  identity,
  kinds,
  lifecycle,
  models,
  registryHeader,
  recordSchema,
  type ContentKey,
  type ContentRecord,
  type Registry,
} from "./model.ts";
import { fingerprint } from "./canonical.ts";
import { originalOf, translationProblems } from "./translation.ts";

export interface ContentIssue {
  code: string;
  id?: string;
  revision?: number;
  field: string;
  file: string;
  hint: string;
}
export class ContentError extends Error {
  readonly issues: ContentIssue[];
  constructor(issues: ContentIssue[]) {
    super(
      issues
        .map(({ code, id, revision, field, file, hint }) =>
          [file, id ? id + "@" + revision : "", field, code, hint]
            .filter(Boolean)
            .join(" "),
        )
        .join("\n"),
    );
    this.name = "ContentError";
    this.issues = issues;
  }
}
export function contentIssue(
  code: string,
  field: string,
  hint: string,
  target?: Partial<ContentKey>,
  file = "registry",
) {
  return {
    code,
    field,
    hint,
    file,
    id: target?.id,
    revision: target?.revision,
  };
}

export function indexRecords(records: ContentRecord[]) {
  const exact = new Map<string, ContentRecord>();
  const history = new Map<string, ContentRecord[]>();
  for (const record of records) {
    exact.set(identity(record), record);
    const series = history.get(record.id) ?? [];
    series.push(record);
    history.set(record.id, series);
  }
  for (const series of history.values())
    series.sort((a, b) => a.revision - b.revision);
  return { exact, history };
}
export function isWithdrawn(registry: Registry, target: ContentKey) {
  return registry.tombstones.some(
    (item) =>
      item.id === target.id &&
      (item.revision === undefined || item.revision === target.revision),
  );
}

export function validateRegistry(
  input: unknown,
  file = "registry",
  timings?: { structureMs?: number; referencesMs?: number },
  origins?: string[],
): Registry {
  const started = performance.now();
  const errors: ContentIssue[] = [];
  const add = (
    code: string,
    field: string,
    hint: string,
    target?: Partial<ContentKey>,
    at = file,
  ) => errors.push(contentIssue(code, field, hint, target, at));

  function structure(
    issues: ZodIssue[],
    prefix: string,
    target?: Partial<ContentKey>,
    at = file,
  ) {
    for (const issue of issues) {
      add(
        "STRUCTURE",
        [prefix, ...issue.path].filter((part) => part !== "").join("."),
        issue.message,
        target,
        at,
      );
    }
  }

  const header = registryHeader.safeParse(input);
  if (!header.success) {
    structure(header.error.issues, "");
    throw new ContentError(errors);
  }
  const recordOrigins = new Map<string, string>();
  const records = header.data.records.flatMap((entry, index) => {
    const at = origins?.[index] ?? file;
    const target = rawIdentity(entry);
    const parsed = recordSchema.safeParse(entry);
    if (!parsed.success) {
      structure(parsed.error.issues, "records." + index, target, at);
      return [];
    }
    const record = parsed.data;
    recordOrigins.set(identity(record), at);
    const model = models[record.kind];
    const payload = model.schema.safeParse(record.data);
    if (!payload.success) structure(payload.error.issues, "data", record, at);
    return [record];
  });
  if (timings) timings.structureMs = performance.now() - started;
  if (errors.length) throw new ContentError(errors);
  const referenceStart = performance.now();
  const data: Registry = { ...header.data, records };
  const report = (
    code: string,
    field: string,
    hint: string,
    target?: ContentKey,
  ) =>
    add(
      code,
      field,
      hint,
      target,
      target ? recordOrigins.get(identity(target)) : undefined,
    );
  const seen = new Set<string>();
  for (const record of records) {
    const entry = identity(record);
    if (seen.has(entry))
      report(
        "DUPLICATE_REVISION",
        "revision",
        "Each ID and revision pair may occur only once",
        record,
      );
    seen.add(entry);
  }
  const { exact, history } = indexRecords(records);
  const translationIdentities = new Map<string, string>();
  const locales = new Set(data.locales);
  const countries = new Set(data.countries);
  if (locales.size !== data.locales.length)
    add("DUPLICATE", "locales", "Remove duplicate locale tags");
  if (countries.size !== data.countries.length)
    add("DUPLICATE", "countries", "Remove duplicate country codes");
  const subdivisions = new Map(
    data.subdivisions.map((item) => [item.code, item.parent]),
  );
  if (subdivisions.size !== data.subdivisions.length)
    add("DUPLICATE", "subdivisions", "Remove duplicate subdivision codes");
  const regions: Edge[] = [];
  for (const [code, parent] of subdivisions) {
    const [country] = code.split("-");
    if (
      !country ||
      !countries.has(country) ||
      (parent !== country &&
        (!subdivisions.has(parent) || !parent.startsWith(country + "-")))
    ) {
      add(
        "REGION_PARENT",
        "subdivisions." + code,
        "Assign a registered parent in the same country",
      );
    }
    if (subdivisions.has(parent)) regions.push({ from: code, to: parent });
  }
  cycle(regions, (value) =>
    add(
      "REGION_CYCLE",
      "subdivisions." + value,
      "Remove circular subdivision parents",
    ),
  );

  const withdrawn = new Set<string>();
  const retiredIds = new Map(
    data.tombstones
      .filter((item) => item.revision === undefined)
      .map((item) => [item.id, item.on]),
  );
  for (const [index, item] of data.tombstones.entries()) {
    const k =
      item.revision === undefined
        ? item.id
        : identity({ id: item.id, revision: item.revision });
    if (withdrawn.has(k))
      add(
        "DUPLICATE",
        "tombstones." + index,
        "Keep a single withdrawal for each target",
      );
    withdrawn.add(k);
  }
  const hierarchy: Edge[] = [];
  const prerequisites: Edge[] = [];
  for (const series of history.values()) {
    const first = series[0];
    if (!first) continue;
    for (const [index, record] of series.entries()) {
      const previous = series[index - 1];
      const retiredOn = retiredIds.get(record.id);
      if (
        retiredOn &&
        record.changedOn > retiredOn &&
        record.state !== "WITHDRAWN"
      )
        report(
          "RETIRED_ID",
          "id",
          "Do not reuse a withdrawn logical ID",
          record,
        );
      const followsTombstone =
        record.previous?.id === record.id &&
        record.previous.revision === record.revision - 1 &&
        withdrawn.has(identity(record.previous));
      if (
        record.kind !== first.kind ||
        record.purpose !== first.purpose ||
        record.createdOn !== first.createdOn ||
        (!followsTombstone &&
          (previous
            ? record.revision !== previous.revision + 1 ||
              !record.previous ||
              identity(record.previous) !== identity(previous) ||
              record.changedOn < previous.changedOn
            : record.revision !== 1 ||
              record.previous !== undefined ||
              record.change !== "initial"))
      ) {
        report(
          "REVISION_CHAIN",
          "previous",
          "Keep the same kind and creation date; link each consecutive revision to its predecessor",
          record,
        );
      }
      if (
        record.changedOn < record.createdOn ||
        (record.revision > 1 && record.change === "initial") ||
        record.relearn !== (record.impact === "relearn")
      ) {
        report(
          "REVISION_METADATA",
          "changedOn",
          "Correct dates, change type and the learning impact",
          record,
        );
      }
      for (const field of [
        "locale",
        "targetLocale",
        "supportLocale",
      ] as const) {
        const tag = record[field];
        if (tag && !locales.has(tag))
          report(
            "UNKNOWN_LOCALE",
            field,
            "Register the content locale",
            record,
          );
      }
      if (!kinds.includes(record.kind)) continue;
      const prefix = record.kind.replace(
        /[A-Z]/g,
        (letter) => "-" + letter.toLowerCase(),
      );
      if (!record.id.startsWith(prefix + ":"))
        report(
          "ID_KIND",
          "id",
          "Use the namespace for the declared content kind",
          record,
        );
      const scope = record.scope;
      if (scope.kind !== "international" && !countries.has(scope.country))
        report(
          "UNKNOWN_COUNTRY",
          "scope.country",
          "Register the country",
          record,
        );
      if (
        scope.kind === "subdivision" &&
        (!subdivisions.has(scope.subdivision) ||
          !scope.subdivision.startsWith(scope.country + "-"))
      ) {
        report(
          "UNKNOWN_SUBDIVISION",
          "scope.subdivision",
          "Use a subdivision registered under the selected country",
          record,
        );
      }
      for (const id of new Set(record.disciplines)) {
        if (history.get(id)?.[0]?.kind !== "discipline")
          report(
            "DISCIPLINE_LINK",
            "disciplines",
            "Link a registered discipline ID",
            record,
          );
      }
      if (new Set(record.disciplines).size !== record.disciplines.length)
        report(
          "DUPLICATE",
          "disciplines",
          "Remove duplicate discipline references",
          record,
        );
      if (
        record.purpose === "listing" &&
        (!["discipline", "topic", "course"].includes(record.kind) ||
          !record.slug ||
          !record.visibility ||
          record.state !== "DRAFT" ||
          record.slug !== record.slug.normalize("NFC") ||
          record.slug !== record.slug.toLowerCase())
      ) {
        report(
          "LISTING_CONTRACT",
          "slug",
          "Use a stable normalized slug and a distinct draft-state listing for navigation only",
          record,
        );
      }
      if (record.purpose === "learning" && record.visibility !== undefined)
        report(
          "LISTING_CONTRACT",
          "visibility",
          "Release learning data through review and approval",
          record,
        );
      if (record.kind === "locale" && !locales.has(String(record.data.code)))
        report(
          "UNKNOWN_LOCALE",
          "data.code",
          "Register the locale definition",
          record,
        );
      if (record.kind === "country" && !countries.has(String(record.data.code)))
        report(
          "UNKNOWN_COUNTRY",
          "data.code",
          "Register the country definition",
          record,
        );
      if (
        record.kind === "subdivision" &&
        !subdivisions.has(String(record.data.code))
      )
        report(
          "UNKNOWN_SUBDIVISION",
          "data.code",
          "Register the subdivision definition",
          record,
        );

      const roles = models[record.kind].roles as Record<
        string,
        { targets: readonly string[]; min: number; max: number }
      >;
      const counts = new Map<string, number>();
      const linked = new Set<string>();
      const mappingPositions = new Set<string>();
      for (const [position, link] of record.links.entries()) {
        const field = "links." + position;
        const rule = Object.hasOwn(roles, link.role)
          ? roles[link.role]
          : undefined;
        const found = exact.get(identity(link.target));
        counts.set(link.role, (counts.get(link.role) ?? 0) + 1);
        const signature = link.role + ":" + identity(link.target);
        if (linked.has(signature))
          report(
            "DUPLICATE_LINK",
            field,
            "Remove the duplicate typed link",
            record,
          );
        linked.add(signature);
        if (!rule)
          report(
            "INVALID_ROLE",
            field,
            "Use a relationship allowed by the content type",
            record,
          );
        if (!found)
          report(
            "MISSING_REFERENCE",
            field,
            "Register the exact target ID and revision",
            record,
          );
        if (!found || !rule) continue;
        if (!rule.targets.includes(found.kind))
          report(
            "REFERENCE_TYPE",
            field,
            "Link a compatible content type",
            record,
          );
        if (found.id === record.id)
          report(
            "SELF_REFERENCE",
            field,
            "Do not link content to its own logical ID",
            record,
          );
        if (record.state === "APPROVED" || record.state === "PUBLISHED") {
          if (
            withdrawn.has(found.id) ||
            withdrawn.has(identity(found)) ||
            found.state === "WITHDRAWN" ||
            found.state === "ARCHIVED" ||
            found.state === "DEPRECATED"
          ) {
            report(
              "WITHDRAWN_REFERENCE",
              field,
              "Replace the retired link before publication",
              record,
            );
          }
        }
        if (
          record.kind === "translation" &&
          link.role === "original" &&
          found.locale === record.locale
        ) {
          report(
            "TRANSLATION_LOCALE",
            field,
            "Choose a different registered translation locale",
            record,
          );
        }
        if (record.kind === "course" && link.role === "topic") {
          const subject = record.links.find(
            (candidate) => candidate.role === "subject",
          );
          const topicSubject = found.links.find(
            (candidate) => candidate.role === "subject",
          );
          if (subject?.target.id !== topicSubject?.target.id)
            report(
              "COURSE_TOPIC",
              field,
              "The course and topic must share a discipline",
              record,
            );
        }
        if (record.kind === "curriculum" && link.role === "mapping") {
          const own = record.links.find(
            ({ role }) => role === "framework",
          )?.target;
          const mapping = found.links.find(
            ({ role }) => role === "framework",
          )?.target;
          if (!own || !mapping || identity(own) !== identity(mapping)) {
            report(
              "CURRICULUM_FRAMEWORK",
              field,
              "Use the same framework revision for the curriculum and its mapping",
              record,
            );
          }
          if (found.data.alignment) {
            const position = JSON.stringify([
              found.data.levelCode,
              (found.data.alignment as { subject: string }).subject,
              found.data.order,
            ]);
            if (mappingPositions.has(position))
              report(
                "DUPLICATE_MAPPING",
                field,
                "Use one mapping per local stage, subject and sequence position",
                record,
              );
            mappingPositions.add(position);
            if (JSON.stringify(found.scope) !== JSON.stringify(record.scope))
              report(
                "MAPPING_SCOPE",
                field,
                "Use a mapping within the same territorial scope",
                record,
              );
          }
        }
        if (record.kind === "curriculum" && link.role === "replaces") {
          if (
            Number(found.data.year) >= Number(record.data.year) ||
            JSON.stringify(found.scope) !== JSON.stringify(record.scope)
          )
            report(
              "CURRICULUM_SUCCESSION",
              field,
              "Link an earlier curriculum from the same territory",
              record,
            );
        }
        if (
          record.kind === "exam" &&
          record.data.education &&
          link.role === "policy" &&
          !found.links.some(
            ({ role, target }) =>
              role === "exam" && identity(target) === identity(record),
          )
        )
          report(
            "EXAM_POLICY_REVISION",
            field,
            "Pin grading policies to this exact exam revision",
            record,
          );

        if (
          link.role === "parent" &&
          ["discipline", "topic", "unit", "subdivision"].includes(record.kind)
        ) {
          hierarchy.push({ from: identity(record), to: identity(found) });
        }
        if (link.role === "prerequisite" || link.role === "prerequisites") {
          prerequisites.push({ from: identity(record), to: identity(found) });
        }
      }
      for (const [role, rule] of Object.entries(roles)) {
        const count = counts.get(role) ?? 0;
        if (count < rule.min || count > rule.max)
          report(
            "LINK_CARDINALITY",
            "links." + role,
            "Register the required number of exact links",
            record,
          );
      }
      if (record.kind === "question" && record.data.practice) {
        const details = questionDetails.parse(record.data.practice);
        const type = record.data.type as QuestionType;
        const issue = questionInputProblem(type, details);
        if (issue || record.data.options !== undefined) {
          report(
            "QUESTION_INPUT",
            "data.practice",
            issue ?? "Use stable practice option IDs",
            record,
          );
        }
        const answers = record.links.filter(({ role }) => role === "answer");
        const needsChoiceKey = [
          "choice",
          "multiple",
          "boolean",
          "order",
        ].includes(type);
        if (!answers.length)
          report(
            "QUESTION_ANSWER",
            "links.answer",
            "Register an exact model answer revision",
            record,
          );
        for (const { target } of answers) {
          const answer = exact.get(identity(target));
          const ids = answer?.data.choices as string[] | undefined;
          if (
            needsChoiceKey &&
            (!ids ||
              !ids.length ||
              (["choice", "boolean"].includes(type) && ids.length !== 1) ||
              (type === "order" && ids.length !== details.choices?.length) ||
              ids.some(
                (id) => !details.choices?.some((choice) => choice.id === id),
              ))
          ) {
            report(
              "QUESTION_ANSWER_OPTIONS",
              "links.answer",
              "Use the stable choice identifiers for this revision",
              record,
            );
          }
        }
        if (record.scope.kind !== "international") {
          const applicable = record.scope;
          for (const { role, target } of record.links) {
            if (role !== "curriculum" && role !== "exam") continue;
            const scope = exact.get(identity(target))?.scope;
            if (
              scope &&
              scope.kind !== "international" &&
              (scope.country !== applicable.country ||
                (scope.kind === "subdivision" &&
                  applicable.kind === "subdivision" &&
                  scope.subdivision !== applicable.subdivision))
            ) {
              report(
                "QUESTION_JURISDICTION",
                "links." + role,
                "Use a curriculum or exam revision for the applicable region",
                record,
              );
            }
          }
        }
        if (
          Boolean(details.part) !==
          record.links.some(({ role }) => role === "stimulus")
        )
          report(
            "QUESTION_PART",
            "data.practice.part",
            "Use a part ID with the exact shared stimulus revision",
            record,
          );
      }
      if (record.kind === "translation") {
        const target = originalOf(record);
        const original = target && exact.get(identity(target));
        if (
          previous &&
          (originalOf(first)?.id !== target?.id ||
            first.locale !== record.locale ||
            (originalOf(previous)?.revision ?? 0) > (target?.revision ?? 0))
        )
          report(
            "TRANSLATION_REVISION",
            "links.original",
            "Keep the source identity and target language; advance or retain the source revision",
            record,
          );
        if (original) {
          const pair = identity(original) + ":" + record.locale;
          const priorId = translationIdentities.get(pair);
          if (priorId && priorId !== record.id)
            report(
              "DUPLICATE_TRANSLATION",
              "links.original",
              "Use revisions of the existing translation for the same source edition and language",
              record,
            );
          translationIdentities.set(pair, record.id);
          for (const problem of translationProblems(record, original, (key) =>
            exact.get(identity(key)),
          ))
            report(problem.code, problem.field, problem.hint, record);
        }
      }
      if (
        record.kind === "prerequisite" ||
        record.kind === "knowledgeRelation"
      ) {
        const from = record.links.find((link) => link.role === "from")?.target;
        const to = record.links.find(
          (link) =>
            link.role === (record.kind === "prerequisite" ? "requires" : "to"),
        )?.target;
        const starts = record.data.effectiveFrom;
        const ends = record.data.effectiveUntil;
        if (
          typeof starts === "string" &&
          typeof ends === "string" &&
          starts >= ends
        )
          report(
            "KNOWLEDGE_RELATION_PERIOD",
            "data.effectiveUntil",
            "End the relation after it starts",
            record,
          );
        if (from?.id && from.id === to?.id)
          report(
            "KNOWLEDGE_SELF_REFERENCE",
            "links",
            "Relate distinct knowledge identities",
            record,
          );
        if (record.data.anyOf && record.data.requirement === "recommended")
          report(
            "KNOWLEDGE_CONDITION",
            "data.anyOf",
            "Use an OR group only for required prerequisites",
            record,
          );
        if (
          from &&
          to &&
          record.kind === "prerequisite" &&
          record.data.requirement !== "recommended"
        )
          prerequisites.push({ from: identity(from), to: identity(to) });
      }
      if (record.kind === "curriculumMapping") {
        const framework = record.links.find(
          (link) => link.role === "framework",
        );
        const target = framework && exact.get(identity(framework.target));
        const levels = target?.data.levels;
        const alignment = record.data.alignment as
          { localStages: string[] } | undefined;
        if (
          !Array.isArray(levels) ||
          !levels.some((entry) => entry.code === record.data.levelCode) ||
          (alignment &&
            (!alignment.localStages.includes(String(record.data.levelCode)) ||
              alignment.localStages.some(
                (code) => !levels.some((entry) => entry.code === code),
              )))
        ) {
          report(
            "CURRICULUM_LEVEL",
            "data.levelCode",
            "Map to a level registered by the referenced framework revision",
            record,
          );
        }
      }
      if (record.kind === "exam" && record.data.education) {
        const exam = examDetails.safeParse(record.data.education).data;
        if (
          exam &&
          exam.sections.reduce(
            (minutes, section) => minutes + section.minutes,
            0,
          ) > Number(record.data.durationMinutes)
        )
          report(
            "EXAM_DURATION",
            "data.education.sections",
            "Keep section time within the exact exam time limit",
            record,
          );
        if (exam?.policy === "official-verified" && !counts.get("policy"))
          report(
            "EXAM_POLICY_REQUIRED",
            "links.policy",
            "Link the verified official grading policy revision",
            record,
          );
      }
      if (record.kind === "regionalContent") {
        const value = regionalDates(record);
        if (
          scope.kind === "international" ||
          value.asOf < record.createdOn ||
          (value.endsBefore && value.endsBefore <= value.effectiveOn) ||
          value.reviewBy <= value.reviewedOn
        ) {
          report(
            "REGIONAL_PERIOD",
            "data.dates",
            "Use a territorial scope and valid half-open dates and review interval",
            record,
          );
        }
      }
    }
  }
  cycle(hierarchy, (value) =>
    add(
      "HIERARCHY_CYCLE",
      "links.parent",
      "Remove circular parents near " + value,
    ),
  );
  cycle(prerequisites, (value) =>
    add(
      "PREREQUISITE_CYCLE",
      "links.prerequisite",
      "Remove circular prerequisites near " + value,
    ),
  );
  const regional = new Map<string, ContentRecord[]>();
  for (const record of [...history.values()].flatMap((items) =>
    items.slice(-1),
  )) {
    if (
      record.kind !== "regionalContent" ||
      !["APPROVED", "PUBLISHED"].includes(record.state) ||
      withdrawn.has(record.id) ||
      withdrawn.has(identity(record))
    )
      continue;
    const group = JSON.stringify([
      record.scope,
      record.locale,
      record.data.domain,
      record.data.instrument,
    ]);
    const members = regional.get(group) ?? [];
    members.push(record);
    regional.set(group, members);
  }
  for (const members of regional.values()) {
    members.sort((a, b) =>
      regionalDates(a).effectiveOn.localeCompare(regionalDates(b).effectiveOn),
    );
    for (let index = 1; index < members.length; index++) {
      const before = members[index - 1]!;
      const after = members[index]!;
      const until = regionalDates(before).endsBefore;
      if (!until || until > regionalDates(after).effectiveOn)
        report(
          "REGIONAL_CONFLICT",
          "data.dates.effectiveOn",
          "Resolve overlapping current records for the same instrument, language and jurisdiction",
          after,
        );
    }
  }

  const sources = uniqueControl(data.sources, "source", add);
  const licenses = uniqueControl(data.licenses, "license", add);
  uniqueControl(data.rights, "rights", add);
  for (const source of data.sources) {
    if (
      !exact.has(identity(source.target)) ||
      source.publishedOn > source.accessedOn
    )
      report(
        "SOURCE_CONTRACT",
        "sources",
        "Assign an existing revision and chronological source dates",
        source.target,
      );
  }
  for (const rights of data.rights) {
    const source = sources.get(rights.sourceId);
    if (
      !source ||
      identity(source.target) !== identity(rights.target) ||
      !licenses.has(rights.licenseId)
    )
      report(
        "RIGHTS_CONTRACT",
        "rights",
        "Link a source for the same revision and a registered license",
        rights.target,
      );
  }
  for (const review of data.reviews) {
    const target = exact.get(identity(review.target));
    if (
      !target ||
      review.on < target.changedOn ||
      review.actor === target.author ||
      (review.type === "expert"
        ? review.role !== "expert"
        : !["reviewer", "expert"].includes(review.role))
    ) {
      report(
        "REVIEW_CONTRACT",
        "reviews",
        "Use an independent reviewer for an existing revision; expert reviews require the expert role",
        review.target,
      );
    }
  }
  for (const approval of data.approvals) {
    const target = exact.get(identity(approval.target));
    if (
      !target ||
      approval.on < target.changedOn ||
      approval.actor === target.author ||
      approval.role !== "publisher" ||
      (approval.expiresBefore && approval.expiresBefore <= approval.on)
    ) {
      report(
        "APPROVAL_CONTRACT",
        "approvals",
        "Use independent publisher approval with valid dates",
        approval.target,
      );
    }
  }
  const replacements = new Map<string, (typeof data.replacements)[number]>();
  for (const item of data.replacements) {
    const from = identity(item.from);
    const target = exact.get(identity(item.to));
    if (
      replacements.has(from) ||
      from === identity(item.to) ||
      !target ||
      withdrawn.has(item.to.id) ||
      withdrawn.has(identity(item.to))
    ) {
      report(
        "REPLACEMENT",
        "replacements",
        "Assign one live, distinct successor",
        item.from,
      );
    }
    if (
      !exact.has(from) &&
      !withdrawn.has(item.from.id) &&
      !withdrawn.has(from)
    ) {
      report(
        "REPLACEMENT",
        "replacements",
        "Keep either the previous revision or its tombstone",
        item.from,
      );
    }
    replacements.set(from, item);
  }
  cycle(
    [...replacements.values()].map(({ from, to }) => ({
      from: identity(from),
      to: identity(to),
    })),
    (value) =>
      add(
        "REPLACEMENT_CYCLE",
        "replacements",
        "Remove circular replacements near " + value,
      ),
  );

  const aliases = new Set<string>();
  for (const alias of data.aliases) {
    let decoded = "";
    try {
      decoded = decodeURIComponent(alias.from);
    } catch {
      /* Invalid path is reported below. */
    }
    if (
      aliases.has(decoded) ||
      !/^\/(subjects|courses)\/[\p{L}\p{N}][\p{L}\p{N}\p{M}-]*(?:\/[\p{L}\p{N}][\p{L}\p{N}\p{M}-]*)?\/$/u.test(
        decoded,
      ) ||
      history.get(alias.to)?.at(-1)?.purpose !== "listing"
    )
      add(
        "ROUTE_ALIAS",
        "aliases",
        "Use one safe old route pointing directly to a registered navigation ID",
      );
    aliases.add(decoded);
  }
  if (timings) timings.referencesMs = performance.now() - referenceStart;
  if (errors.length) throw new ContentError(errors);
  return data;
}

function rawIdentity(value: unknown): Partial<ContentKey> {
  if (!value || typeof value !== "object") return {};
  const record = value as Record<string, unknown>;
  return {
    id: typeof record.id === "string" ? record.id : undefined,
    revision: typeof record.revision === "number" ? record.revision : undefined,
  };
}
function uniqueControl<T extends { id: string }>(
  records: T[],
  namespace: string,
  add: (code: string, field: string, hint: string) => void,
) {
  const result = new Map<string, T>();
  for (const record of records) {
    if (!record.id.startsWith(namespace + ":") || result.has(record.id))
      add("CONTROL_ID", namespace, "Assign a unique " + namespace + " ID");
    result.set(record.id, record);
  }
  return result;
}

type Edge = { from: string; to: string };
function cycle(edges: Edge[], found: (node: string) => void) {
  const counts = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  for (const { from, to } of edges) {
    counts.set(to, (counts.get(to) ?? 0) + 1);
    if (!counts.has(from)) counts.set(from, 0);
    const next = outgoing.get(from) ?? [];
    next.push(to);
    outgoing.set(from, next);
  }
  const queue = [...counts].flatMap(([node, count]) =>
    count === 0 ? [node] : [],
  );
  for (let index = 0; index < queue.length; index++) {
    for (const next of outgoing.get(queue[index]!) ?? []) {
      const nextCount = counts.get(next)! - 1;
      counts.set(next, nextCount);
      if (nextCount === 0) queue.push(next);
    }
  }
  if (queue.length !== counts.size) {
    const node = [...counts].find(([, count]) => count > 0)?.[0];
    if (node) found(node);
  }
}

export function regionalDates(record: Pick<ContentRecord, "data">) {
  return record.data.dates as {
    asOf: string;
    effectiveOn: string;
    endsBefore?: string;
    reviewedOn: string;
    reviewBy: string;
  };
}

export function assertHistoryPreserved(before: Registry, after: Registry) {
  const { exact } = indexRecords(after.records);
  for (const older of before.records) {
    const current = exact.get(identity(older));
    if (!current && isWithdrawn(after, older)) continue;
    if (
      !current ||
      (([
        "APPROVED",
        "PUBLISHED",
        "DEPRECATED",
        "ARCHIVED",
        "WITHDRAWN",
      ].includes(older.state) ||
        older.visibility === "listed") &&
        fingerprint(older) !== fingerprint(current))
    ) {
      throw new ContentError([
        contentIssue(
          "IMMUTABLE_REVISION",
          "revision",
          "Preserve the old revision or register a tombstone; create a new revision for edits",
          older,
        ),
      ]);
    }
    if (
      older.state !== current.state &&
      !lifecycle[older.state].includes(current.state)
    ) {
      throw new ContentError([
        contentIssue(
          "STATE_TRANSITION",
          "state",
          "Use a permitted lifecycle transition",
          older,
        ),
      ]);
    }
  }
}
