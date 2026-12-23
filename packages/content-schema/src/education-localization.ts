import { fingerprint } from "./canonical.ts";
import {
  identity,
  models,
  type ContentRecord,
  type Registry,
} from "./model.ts";
import {
  originalOf,
  preservesNumericalFacts,
  translationProblems,
} from "./translation.ts";
import { indexRecords, isWithdrawn } from "./validation.ts";

const retired = new Set(["ARCHIVED", "DEPRECATED", "WITHDRAWN"]);
const supported = new Set(models.translation.roles.original!.targets);
// These records have user-facing labels or prose, but cannot yet be represented
// in full by the existing translation contract. Keep their scope visible.
const additionalEducationalKinds = new Set([
  "learningObjective",
  "reference",
  "assessment",
  "image",
  "audio",
  "diagram",
  "chart",
  "map",
  "mediaReference",
  "experimentModule",
  "simulationConfiguration",
  "questionGenerator",
  "levelFramework",
  "curriculumMapping",
  "examFramework",
  "prerequisite",
  "relatedConcept",
  "knowledgeRelation",
]);

function active(registry: Registry, row: ContentRecord) {
  return (
    !retired.has(row.state) &&
    !isWithdrawn(registry, row) &&
    !registry.replacements.some(({ from }) => identity(from) === identity(row))
  );
}

export function educationLocalizationInventory(registry: Registry) {
  const { history } = indexRecords(registry.records);
  const latest = [...history.values()].map((series) => series.at(-1)!);
  const authored = latest.filter(
    (row) => row.origin === "authored" && row.purpose === "learning",
  );
  const listings = latest.filter(
    (row) =>
      row.origin === "authored" &&
      row.purpose === "listing" &&
      supported.has(row.kind) &&
      active(registry, row),
  );
  const listingKinds: Record<string, number> = {};
  for (const row of listings)
    listingKinds[row.kind] = (listingKinds[row.kind] ?? 0) + 1;
  const originals = authored.filter((row) => row.kind !== "translation");
  const sourceRows = originals.filter(
    (row) => supported.has(row.kind) && active(registry, row),
  );
  const excluded = originals.filter(
    (row) => supported.has(row.kind) && !active(registry, row),
  );
  const contractGaps = originals.filter(
    (row) => additionalEducationalKinds.has(row.kind) && active(registry, row),
  );
  const candidateRows = authored.filter((row) => row.kind === "translation");
  const sourceById = new Map(sourceRows.map((row) => [row.id, row]));
  const candidates = new Map<string, ContentRecord>();
  const reviewQueue = [];
  const staleQueue = [];
  let stale = 0;
  let inactive = 0;
  let duplicate = 0;
  let independentReviewed = 0;
  let approved = 0;
  let published = 0;
  const reviews = new Map<string, Registry["reviews"]>();
  for (const review of registry.reviews) {
    const key = identity(review.target);
    const items = reviews.get(key) ?? [];
    items.push(review);
    reviews.set(key, items);
  }
  for (const row of candidateRows) {
    const target = originalOf(row);
    const source = target && sourceById.get(target.id);
    if (
      !source ||
      !target ||
      !active(registry, row) ||
      row.locale === source.locale
    ) {
      inactive++;
      continue;
    }
    if (identity(source) !== identity(target)) {
      stale++;
      staleQueue.push({
        translation: { id: row.id, revision: row.revision },
        locale: row.locale,
        original: target,
        currentOriginal: { id: source.id, revision: source.revision },
        state: "SOURCE_REVIEW_REQUIRED",
      });
      continue;
    }
    const key = identity(source) + ":" + row.locale;
    if (candidates.has(key)) {
      duplicate++;
      continue;
    }
    candidates.set(key, row);
    const independent = (reviews.get(identity(row)) ?? []).filter(
      (entry) =>
        entry.origin === "authored" &&
        entry.actor !== row.author &&
        entry.fingerprint === fingerprint(row) &&
        entry.outcome === "passed",
    );
    const reviewed = ["translation", "terminology"].every((type) =>
      independent.some((entry) => entry.type === type),
    );
    independentReviewed += Number(reviewed);
    approved += Number(row.state === "APPROVED");
    published += Number(row.state === "PUBLISHED");
    reviewQueue.push({
      source: target,
      translation: { id: row.id, revision: row.revision },
      locale: row.locale,
      fingerprint: fingerprint(row),
      independentReviewed: reviewed,
    });
  }

  const byLocale = Object.fromEntries(
    registry.locales.map((locale) => [
      locale,
      { expected: 0, present: 0, missing: 0, original: 0 },
    ]),
  );
  const byDiscipline: Record<
    string,
    { originals: number; expected: number; present: number; missing: number }
  > = {};
  const byKind: Record<
    string,
    { originals: number; expected: number; present: number; missing: number }
  > = {};
  const sourceQueue = [];
  let totalExpected = 0;
  let totalPresent = 0;
  let originalsWithoutCandidate = 0;
  for (const row of sourceRows) {
    const sourceKey = identity(row);
    const missing: string[] = [];
    let present = 0;
    let expected = 0;
    for (const locale of registry.locales) {
      const counts = byLocale[locale]!;
      if (locale === row.locale) {
        counts.original++;
        continue;
      }
      expected++;
      counts.expected++;
      if (candidates.has(sourceKey + ":" + locale)) {
        counts.present++;
        present++;
      } else {
        counts.missing++;
        missing.push(locale);
      }
    }
    totalExpected += expected;
    totalPresent += present;
    if (!present) originalsWithoutCandidate++;
    for (const discipline of row.disciplines) {
      const counts = (byDiscipline[discipline] ??= {
        originals: 0,
        expected: 0,
        present: 0,
        missing: 0,
      });
      counts.originals++;
      counts.expected += expected;
      counts.present += present;
      counts.missing += missing.length;
    }
    const counts = (byKind[row.kind] ??= {
      originals: 0,
      expected: 0,
      present: 0,
      missing: 0,
    });
    counts.originals++;
    counts.expected += expected;
    counts.present += present;
    counts.missing += missing.length;
    if (missing.length)
      sourceQueue.push({
        source: { id: row.id, revision: row.revision },
        kind: row.kind,
        locale: row.locale,
        disciplines: row.disciplines,
        level:
          row.data.level ??
          (row.data.practice as { level?: number } | undefined)?.level ??
          null,
        risk: row.risk,
        fingerprint: fingerprint(row),
        missing,
      });
  }
  // Prioritize standard-risk teaching foundations in under-covered disciplines.
  // High-risk material remains in the queue for its separate expert-review path.
  // Stable exact source keys break ties; actual prerequisite links still need
  // to be consulted when making a specific instructional batch.
  const kindPriority = [
    "course",
    "unit",
    "concept",
    "explanation",
    "example",
    "question",
    "answer",
    "answerExplanation",
    "rubric",
  ];
  const rankKind = (kind: string) => {
    const rank = kindPriority.indexOf(kind);
    return rank < 0 ? kindPriority.length : rank;
  };
  sourceQueue.sort((a, b) => {
    const coverage = (entry: typeof a) =>
      Math.min(
        ...entry.disciplines.map(
          (id) =>
            (byDiscipline[id]?.present ?? 0) /
            Math.max(1, byDiscipline[id]?.expected ?? 0),
        ),
        1,
      );
    return (
      Number(a.risk === "high") - Number(b.risk === "high") ||
      coverage(a) - coverage(b) ||
      rankKind(a.kind) - rankKind(b.kind) ||
      (typeof a.level === "number" ? a.level : 10) -
        (typeof b.level === "number" ? b.level : 10) ||
      b.missing.length - a.missing.length ||
      identity(a.source).localeCompare(identity(b.source), "en")
    );
  });
  reviewQueue.sort((a, b) =>
    identity(a.translation).localeCompare(identity(b.translation), "en"),
  );
  const gapKinds: Record<string, number> = {};
  for (const row of contractGaps)
    gapKinds[row.kind] = (gapKinds[row.kind] ?? 0) + 1;
  return {
    summary: {
      exactRevisions: registry.records.length,
      logicalRecords: history.size,
      authoredLearningOriginals: originals.length,
      authoredLearningLatest: authored.length,
      listingOriginals: listings.length,
      listingKinds,
      listingExpectedSlots: listings.reduce(
        (sum, row) =>
          sum +
          registry.locales.filter((locale) => locale !== row.locale).length,
        0,
      ),
      supportedOriginals: sourceRows.length,
      excludedInactiveOriginals: excluded.length,
      additionalContractGapOriginals: contractGaps.length,
      contractGapKinds: gapKinds,
      originalsWithoutCandidate,
      originalQuestions: originals.filter(
        (row) => row.kind === "question" && active(registry, row),
      ).length,
      logicalTranslations: candidateRows.length,
      translationRevisions: registry.records.filter(
        (row) => row.kind === "translation" && row.origin === "authored",
      ).length,
      expected: totalExpected,
      present: totalPresent,
      missing: totalExpected - totalPresent,
      stale,
      inactive,
      duplicate,
      independentReviewed,
      approved,
      published,
      byLocale,
      byDiscipline,
      byKind,
    },
    sourceQueue,
    reviewQueue,
    staleQueue,
    contractGaps: contractGaps.map((row) => ({
      id: row.id,
      revision: row.revision,
      kind: row.kind,
      disciplines: row.disciplines,
    })),
    listingQueue: listings.map((row) => ({
      id: row.id,
      revision: row.revision,
      locale: row.locale,
      kind: row.kind,
      fingerprint: fingerprint(row),
    })),
  };
}

// A stricter authoring gate for new LQ candidates. The historic registry can
// still contain partial translations; do not silently count those as complete.
export function educationCandidateProblems(
  candidate: ContentRecord,
  source: ContentRecord,
  lookup: (key: { id: string; revision: number }) => ContentRecord | undefined,
) {
  const problems = translationProblems(candidate, source, lookup).map(
    ({ code }) => code,
  );
  const target = originalOf(candidate);
  if (!target || identity(target) !== identity(source))
    problems.push("SOURCE_EDITION");
  if (candidate.locale === source.locale) problems.push("SOURCE_LANGUAGE");
  if (candidate.risk !== source.risk) problems.push("RISK_CHANGED");
  if (
    candidate.targetLocale !== source.targetLocale ||
    candidate.supportLocale !== source.supportLocale
  )
    problems.push("LANGUAGE_ROLE_CHANGED");
  if (source.data.feedback && !candidate.data.feedback)
    problems.push("MISSING_FEEDBACK");
  if (source.kind === "rubric" && !candidate.data.rubricLabels)
    problems.push("MISSING_RUBRIC");
  const sourceBody =
    source.data.prompt ??
    source.data.body ??
    source.data.clue ??
    source.data.summary ??
    source.data.intro ??
    source.data.response ??
    source.data.description ??
    source.data.definition ??
    source.data.outcome ??
    source.data.note;
  if (
    typeof sourceBody === "string" &&
    sourceBody.trim() === String(candidate.data.body).trim()
  )
    problems.push("IDENTICAL_BODY_REVIEW_REQUIRED");
  if (
    !preservesNumericalFacts(
      sourceBody,
      candidate.data.body,
      source.locale,
      candidate.locale,
    )
  )
    problems.push("PROSE_NUMERIC_FACT");
  if ((source.data.format ?? "text") !== (candidate.data.format ?? "text"))
    problems.push("FORMAT_CHANGED");
  return problems;
}

// Script checks are triage, not language identification. In particular Latin
// alphabets, Japanese/Chinese Han characters and technical notation overlap.
function scriptPattern(locale: string) {
  const script = new Intl.Locale(locale).maximize().script;
  if (script === "Jpan")
    return "[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}]";
  if (script === "Hans" || script === "Hant") return "\\p{Script=Han}";
  if (script === "Kore") return "\\p{Script=Hangul}";
  return script ? `\\p{Script=${script}}` : undefined;
}

export function educationCandidateSignals(
  candidate: ContentRecord,
  source: ContentRecord,
) {
  const body = String(candidate.data.body);
  const targetScript = scriptPattern(candidate.locale);
  const sourceScript = scriptPattern(source.locale);
  const signals: string[] = [];
  if (
    targetScript &&
    /\p{L}{4}/u.test(body) &&
    !new RegExp(targetScript, "u").test(body)
  )
    signals.push("EXPECTED_SCRIPT_ABSENT");
  if (
    sourceScript &&
    sourceScript !== targetScript &&
    // Common mathematical symbols, international abbreviations, and the
    // language being taught can intentionally remain in the original script.
    sourceScript !== "\\p{Script=Latn}" &&
    !source.targetLocale &&
    !source.disciplines.includes("discipline:10") &&
    new RegExp(`(?:${sourceScript}){4,}`, "u").test(body)
  )
    signals.push("SOURCE_SCRIPT_REVIEW");
  return signals;
}
