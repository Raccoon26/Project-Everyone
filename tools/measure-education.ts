import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { writeEducation } from "../packages/content-schema/src/education-build.ts";
import type {
  Edition,
  EducationList,
  EducationLocator,
} from "../packages/content-schema/src/education-view.ts";

const countries = [
  "KR",
  "JP",
  "NZ",
  "CA",
  "AU",
  "BR",
  "CL",
  "DE",
  "DK",
  "EG",
  "ES",
  "FI",
  "FR",
  "GB",
  "ID",
  "IN",
  "IT",
  "MX",
  "NG",
  "NO",
  "PL",
  "SA",
  "SE",
  "ZA",
];
const locales = ["en", "ko", "ja", "fr", "mi", "ar"];
const root = await mkdtemp(
  fileURLToPath(new URL("../.git/education-measure-", import.meta.url)),
);
const began = performance.now();
try {
  const sample = Array.from({ length: 4_800 }, (_, i): Edition => {
    const variant = Math.floor(i / 4);
    const country = countries[variant % countries.length]!;
    const locale = locales[variant % locales.length]!;
    const zone = (
      variant % 5
        ? { kind: "country", country }
        : { kind: "subdivision", country, subdivision: `${country}-01` }
    ) as Edition["scope"];
    const revision = (i % 4) + 1;
    const title = `Synthetic education ${variant} revision ${revision}`;
    const stage = "school";
    return {
      id: `curriculum:scale-${variant}`,
      revision,
      kind: "curriculum",
      title,
      locale,
      scope: zone,
      authority: "Synthetic benchmark",
      year: 2020 + revision,
      disciplines: [`discipline:${(variant % 23) + 1}`],
      sources: [],
      translations: [],
      curricula: [],
      policies: [],
      relatedEditions: [],
      curriculum: {
        stage,
        institution: "Synthetic school",
        assessment: "Portfolio",
        period: {
          effectiveOn: `202${revision}-01-01`,
          reviewedOn: "2026-02-01",
          review: "reviewed",
          sourceVersion: String(revision),
        },
      },
      mappings: [
        {
          stage: "stage-a",
          order: 1,
          alignment: {
            relation: "one-to-one",
            localStages: ["stage-a"],
            levels: [variant % 10],
            subject: `Subject ${variant % 48}`,
            depth: "Example",
            basis: "Synthetic",
            limitations: "Benchmark only",
            review: "reviewed",
          },
          objectives: [],
          sequence: [],
        },
      ],
    };
  });
  const generated = performance.now();
  const built = await writeEducation(root, sample);
  const indexed = performance.now();
  async function read<T>(locator: EducationLocator) {
    const bytes = await readFile(
      join(root, "education-data", locator.sha256 + ".json"),
    );
    assert.equal(bytes.length, locator.bytes);
    assert.equal(
      createHash("sha256").update(bytes).digest("hex"),
      locator.sha256,
    );
    return JSON.parse(bytes.toString("utf8")) as T;
  }
  const timings: number[] = [];
  let maxLookupBytes = 0;
  for (const pages of Object.values(built.index.curriculum)) {
    const started = performance.now();
    const page = pages.at(-1)!;
    const results = await read<EducationList>(page);
    const detail = results.at(-1)!;
    const exact = await read<Edition>(detail.detail);
    assert.equal(exact.id, detail.label.id);
    assert.equal(exact.revision, detail.label.revision);
    maxLookupBytes = Math.max(maxLookupBytes, page.bytes + detail.detail.bytes);
    timings.push(performance.now() - started);
  }
  timings.sort((a, b) => a - b);
  console.log(
    JSON.stringify(
      {
        editions: sample.length,
        countries: countries.length,
        territories: timings.length,
        localeCount: locales.length,
        generationMs: generated - began,
        assetBuildMs: indexed - generated,
        lookupP50Ms: timings[Math.floor(timings.length / 2)],
        lookupP95Ms: timings[Math.ceil(timings.length * 0.95) - 1],
        maxLookupBytes,
        files: built.files,
        bytes: built.bytes,
        directoryBytes: Buffer.byteLength(JSON.stringify(built.index)),
        maxRssKiB: process.resourceUsage().maxRSS,
      },
      null,
      2,
    ),
  );
} finally {
  await rm(root, { recursive: true, force: true });
}
