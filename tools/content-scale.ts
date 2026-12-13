import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  addRevision,
  day,
  record,
  ref,
  reviewed,
  testRelease,
} from "../tests/fixtures/content-engine.ts";
import { canonical } from "../packages/content-schema/src/canonical.ts";
import {
  identity,
  type ContentRecord,
} from "../packages/content-schema/src/model.ts";
import { validateRegistry } from "../packages/content-schema/src/validation.ts";
import {
  activateRelease,
  activeSnapshot,
  stageRelease,
} from "../packages/content-schema/src/snapshot.ts";

const smoke = process.argv.includes("--smoke");
const expanded = process.argv.includes("--ten-percent");
const courseCount = smoke ? 2 : expanded ? 100 : 10;
const unitCount = courseCount * 100;
const questionCount = unitCount * 20;
const seed = 271828;
let random = seed;
const tag = () => {
  random = (Math.imul(1664525, random) + 1013904223) >>> 0;
  return random.toString(36);
};
const start = performance.now();
const records: ContentRecord[] = [];
const field = record("discipline:generated", "discipline", {
  intro: "Synthetic scale discipline",
});
const module = record("experiment-module:generated", "experimentModule", {
  moduleKey: "generated",
  contractVersion: 1,
  description: "Synthetic module contract",
});
records.push(field, module);
for (let index = 0; index < courseCount; index++) {
  const course = record(
    "course:scale-" + index,
    "course",
    {
      intro: "Synthetic course",
      level: index % 10,
      objectives: ["Scale measurement"],
      prerequisites: [],
      outline: [],
      aliases: [],
    },
    { links: [ref("subject", field)], disciplines: [field.id] },
  );
  records.push(
    course,
    record(
      "experiment:scale-" + index,
      "experiment",
      { objective: "Synthetic experiment", description: "Scale measurement" },
      { links: [ref("module", module)], disciplines: [field.id] },
    ),
  );
  for (let unitNumber = 0; unitNumber < 100; unitNumber++) {
    const unit = record(
      "unit:scale-" + index + "-" + unitNumber,
      "unit",
      { summary: "Synthetic unit " + tag() },
      { disciplines: [field.id] },
    );
    course.links.push(ref("units", unit));
    records.push(unit);
    for (let questionNumber = 0; questionNumber < 20; questionNumber++) {
      const question = record(
        "question:scale-" + index + "-" + unitNumber + "-" + questionNumber,
        "question",
        { prompt: "Synthetic prompt " + tag(), type: "numeric" },
        { disciplines: [field.id] },
      );
      unit.links.push(ref("question", question));
      records.push(question);
    }
  }
}
const source = reviewed(records);
const generationMs = performance.now() - start;
const timings: {
  extractionMs?: number;
  buildMs?: number;
  structureMs?: number;
  referencesMs?: number;
} = {};
const checked = validateRegistry(source, "generated", timings);
const root = await mkdtemp(join(tmpdir(), "project-everyone-scale-"));
try {
  const snapshot = await stageRelease(root, checked, testRelease, { timings });
  await activateRelease(root, testRelease.id, checked, "test");
  const original = records.find((item) => item.kind === "question")!;
  const change = addRevision(original, {
    data: { ...original.data, prompt: "Revision " + day },
  });
  // Preserve registered control identifiers while adding only the new revision's evidence.
  const added = reviewed([change]);
  checked.records.push(added.records[0]!);
  checked.sources.push({ ...added.sources[0]!, id: "source:revision" });
  checked.rights.push({
    ...added.rights[0]!,
    id: "rights:revision",
    sourceId: "source:revision",
  });
  checked.reviews.push(...added.reviews);
  checked.approvals.push(...added.approvals);
  const next = await stageRelease(root, validateRegistry(checked), {
    ...testRelease,
    id: "test-2",
  });
  await activateRelease(root, "test-2", checked, "test");
  const rollbackStart = performance.now();
  await activateRelease(root, "test-1", checked, "test");
  if ((await activeSnapshot(root, "test"))?.releaseId !== "test-1")
    throw new Error("Rollback did not restore the initial candidate");
  const rollbackMs = performance.now() - rollbackStart;
  const initial = new Map(
    snapshot.manifest.files.map((item) => [item.path, item.sha256]),
  );
  const files = snapshot.manifest.files;
  const manifestBytes = Buffer.byteLength(canonical(snapshot.manifest));
  console.log(
    JSON.stringify(
      {
        seed,
        node: process.version,
        platform: process.platform,
        architecture: process.arch,
        courses: courseCount,
        units: unitCount,
        questions: questionCount,
        experiments: courseCount,
        editorialRecords: records.length,
        generationMs,
        ...timings,
        rollbackMs,
        peakRssKiB: process.resourceUsage().maxRSS,
        files: files.length + 1,
        shardBytes: files.reduce((sum, entry) => sum + entry.bytes, 0),
        manifestBytes: manifestBytes + 1,
        largestFileBytes: Math.max(
          manifestBytes + 1,
          ...files.map((entry) => entry.bytes),
        ),
        changedOrNewShards: next.manifest.files.filter(
          (item) => initial.get(item.path) !== item.sha256,
        ).length,
        removedShards: files.filter(
          (item) =>
            !next.manifest.files.some((other) => other.path === item.path),
        ).length,
        revision: identity(change),
        rollback: "verified",
      },
      null,
      2,
    ),
  );
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
