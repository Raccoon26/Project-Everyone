import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { passkeyLabels } from "../apps/web/src/account/passkey-labels.ts";
import { privacyLabels } from "../apps/web/src/account/privacy-labels.ts";
import { betaLabels } from "../apps/web/src/beta/labels.ts";

const root = new URL("../", import.meta.url);
const path = "content/localization/";
const read = (file) => JSON.parse(readFileSync(new URL(file, root), "utf8"));
const progress = read(path + "quality-progress.json");
const baselineReport = read(progress.baselineReport);
const locales = read(path + "locales.json");
const englishCommon = read(path + "messages/en.json");
const englishSections = read(path + "sections/en.json");
const flatten = (value, prefix = "") =>
  Object.fromEntries(
    Object.entries(value).flatMap(([key, child]) =>
      typeof child === "string"
        ? [[prefix + key, child]]
        : Object.entries(flatten(child, prefix + key + ".")),
    ),
  );
const sectionKeys = Object.keys(flatten(englishSections));
const commonKeys = Object.keys(englishCommon);
const allKeys = [
  ...commonKeys.map((k) => "common." + k),
  ...sectionKeys.map((k) => "section." + k),
];
const allKeySet = new Set(allKeys);
const readPrior = (file, ref = progress.baseline) =>
  JSON.parse(
    execFileSync("git", ["show", `${ref}:${file}`], {
      cwd: fileURLToPath(root),
      encoding: "utf8",
    }),
  );
const compareBaseline = process.argv.includes("--compare-baseline");
const priorEnglish = compareBaseline
  ? readPrior(path + "messages/en.json", baselineReport.base)
  : englishCommon;
const supplemental = {
  passkey: passkeyLabels,
  privacy: privacyLabels,
  beta: betaLabels,
};
const supplementalKeys = Object.values(supplemental).reduce(
  (sum, labels) => sum + Object.keys(labels("en")).length,
  0,
);
const rows = [];
for (const [locale, metadata] of Object.entries(locales)) {
  const commonPath = path + `messages/${locale}.json`;
  const sectionPath = path + `sections/${locale}.json`;
  const common = read(commonPath);
  const sections = flatten(read(sectionPath));
  const present = {
    ...Object.fromEntries(
      Object.entries(common).map(([k, v]) => ["common." + k, v]),
    ),
    ...Object.fromEntries(
      Object.entries(sections).map(([k, v]) => ["section." + k, v]),
    ),
  };
  const prior = new Set();
  if (progress.prior.locales.includes(locale)) {
    for (const key of progress.prior.commonKeys) prior.add("common." + key);
    for (const key of progress.prior.sectionAllKeys)
      prior.add("section." + key);
    if (progress.prior.existingThree.includes(locale))
      for (const key of progress.prior.sectionExistingThree)
        prior.add("section." + key);
    else
      for (const key of progress.prior.commonAdditional)
        prior.add("common." + key);
    const oldRow = baselineReport.locales.find((row) => row.locale === locale);
    assert.equal(
      prior.size,
      oldRow.directCandidateKeys,
      `LQ-01 coverage mismatch: ${locale}`,
    );
  }
  const reviewed = new Set(prior);
  const checkedBatches = [];
  for (const batch of progress.batches) {
    if (!batch.locales.includes(locale)) continue;
    const keys = [
      ...batch.reviewedSectionKeys.map((k) => "section." + k),
      ...batch.reviewedCommonKeys.map((k) => "common." + k),
    ];
    let added = 0;
    for (const key of keys) {
      assert(allKeySet.has(key), `Unknown reviewed key: ${key}`);
      assert(
        typeof present[key] === "string" && present[key].trim(),
        `A reviewed key has no authored value: ${locale}/${key}`,
      );
      if (!reviewed.has(key)) added++;
      reviewed.add(key);
    }
    checkedBatches.push({ id: batch.id, reviewedNewKeys: added });
  }
  for (const key of reviewed) {
    assert(allKeySet.has(key), `Unknown reviewed key ${locale}/${key}`);
    assert(
      typeof present[key] === "string" && present[key].trim(),
      `Missing reviewed key ${locale}/${key}`,
    );
  }
  const missingKeys = allKeys.filter((k) => !Object.hasOwn(present, k));
  const unreviewedKeys = allKeys.filter((k) => !reviewed.has(k));
  const identical =
    locale === "en"
      ? []
      : commonKeys
          .filter(
            (k) =>
              common[k] === englishCommon[k] || common[k] === priorEnglish[k],
          )
          .map((k) => "common." + k);
  const identicalSections =
    locale === "en"
      ? []
      : Object.entries(flatten(englishSections))
          .filter(([k, v]) => sections[k] === v)
          .map(([k]) => "section." + k);
  const knownShared = new Set(["common.brand", "section.search.fields.level"]);
  const sameLanguageCandidates = [...identical, ...identicalSections].filter(
    (k) => !knownShared.has(k),
  );
  const nonLatin = new Intl.Locale(locale).maximize().script !== "Latn";
  const mixedScriptCandidates = nonLatin
    ? Object.entries(present)
        .filter(
          ([key, value]) =>
            !sameLanguageCandidates.includes(key) &&
            /[A-Za-z]{3,}/u.test(value.replace(/\{[^}]+\}/gu, "")),
        )
        .map(([key]) => key)
    : [];
  let newlyWritten = null;
  let modified = null;
  if (compareBaseline && progress.prior.locales.includes(locale)) {
    const oldCommon = readPrior(commonPath);
    const oldSections = flatten(readPrior(sectionPath));
    newlyWritten = Object.keys(sections).filter(
      (k) => !Object.hasOwn(oldSections, k),
    ).length;
    modified =
      Object.keys(common).filter(
        (k) => Object.hasOwn(oldCommon, k) && common[k] !== oldCommon[k],
      ).length +
      Object.keys(sections).filter(
        (k) => Object.hasOwn(oldSections, k) && sections[k] !== oldSections[k],
      ).length;
  }
  const approvedSource = locale === "en" || locale === "ko";
  rows.push({
    locale,
    status: metadata.status,
    totals: {
      expected: allKeys.length,
      present: allKeys.length - missingKeys.length,
      priorReviewed: prior.size,
      thisReviewed: reviewed.size - prior.size,
      cumulativeReviewed: reviewed.size,
      coveragePercent:
        Math.round((reviewed.size / allKeys.length) * 10000) / 100,
      missing: missingKeys.length,
      remainingReview: unreviewedKeys.length,
      newlyWritten,
      modified,
      englishIdenticalCandidates: sameLanguageCandidates.length,
      mixedScriptCandidates: mixedScriptCandidates.length,
      supplementalExpected: supplementalKeys,
      supplementalAuthored: approvedSource ? supplementalKeys : 0,
      supplementalFallback: approvedSource ? 0 : supplementalKeys,
    },
    batches: checkedBatches,
    exactReviewedKeys: [...reviewed].sort(),
    remainingKeys: unreviewedKeys,
    missingKeys,
    englishIdenticalCandidates: sameLanguageCandidates,
    mixedScriptCandidates,
    reviewedContentHash: createHash("sha256")
      .update(
        JSON.stringify([...reviewed].sort().map((key) => [key, present[key]])),
      )
      .digest("hex"),
    independentReview: "PENDING",
  });
}
const summation = (key) =>
  rows.reduce((n, row) => n + (row.totals[key] ?? 0), 0);
const totals = Object.fromEntries(
  [
    "expected",
    "present",
    "priorReviewed",
    "thisReviewed",
    "cumulativeReviewed",
    "missing",
    "remainingReview",
    "englishIdenticalCandidates",
    "mixedScriptCandidates",
    "supplementalExpected",
    "supplementalAuthored",
    "supplementalFallback",
  ].map((k) => [k, summation(k)]),
);
if (compareBaseline) {
  totals.newlyWritten = summation("newlyWritten");
  totals.modified = summation("modified");
}
totals.coveragePercent =
  Math.round((totals.cumulativeReviewed / totals.expected) * 10000) / 100;
if (process.argv.includes("--check")) {
  // A later edit to an already reviewed expression needs a new editorial
  // checkpoint. Newly added keys remain unreviewed until explicitly listed.
  const snapshot = read("docs/localization/quality-02-audit.json");
  for (const row of rows) {
    const saved = snapshot.locales.find((entry) => entry.locale === row.locale);
    assert(saved, `Update the localization checkpoint for ${row.locale}`);
    assert.equal(
      saved.reviewedContentHash,
      row.reviewedContentHash,
      `Recheck the edited localization values for ${row.locale}`,
    );
    for (const key of [
      "expected",
      "present",
      "cumulativeReviewed",
      "missing",
      "remainingReview",
    ])
      assert.equal(
        saved.totals[key],
        row.totals[key],
        `Update the localization checkpoint: ${row.locale}/${key}`,
      );
  }
  console.log(
    `UI review ledger: ${totals.cumulativeReviewed}/${totals.expected} directly edited candidates; ${totals.missing} section slots unwritten; ${totals.remainingReview} total slots awaiting editorial review.`,
  );
} else {
  const summary = process.argv.includes("--summary");
  console.log(
    JSON.stringify(
      {
        schemaVersion: 1,
        base: progress.baseline,
        reviewLevel: progress.reviewLevel,
        totals,
        supplemental: Object.fromEntries(
          Object.entries(supplemental).map(([name, fn]) => [
            name,
            {
              keys: Object.keys(fn("en")),
              authoredLocales: ["ko", "en"],
              review: "not counted in comparable LQ-01 denominator",
            },
          ]),
        ),
        locales: summary
          ? rows.map(
              ({
                locale,
                status,
                totals,
                batches,
                reviewedContentHash,
                independentReview,
              }) => ({
                locale,
                status,
                totals,
                batches,
                reviewedContentHash,
                independentReview,
              }),
            )
          : rows,
      },
      null,
      2,
    ),
  );
}
