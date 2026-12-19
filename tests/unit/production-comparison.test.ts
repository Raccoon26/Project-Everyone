import {
  mkdir,
  mkdtemp,
  readFile,
  rmdir,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { expect, it } from "vitest";
import { compareProductionBatches } from "../../tools/production-comparison.ts";
import { checkProductionSimilarity } from "../../tools/check-production-similarity.ts";
import {
  fingerprint,
  sha256,
} from "../../packages/content-schema/src/canonical.ts";
import { buildBank } from "../../packages/assessment-engine/src/bank.ts";
import {
  addRevision,
  record,
  ref,
  registry,
} from "../fixtures/content-engine.ts";
import type { ContentRecord } from "../../packages/content-schema/src/model.ts";

const draft = { origin: "authored" } as const;
const batch = (...records: ContentRecord[]) => ({
  records,
  sources: [],
  rights: [],
  licenses: [],
});
const question = (id: string, prompt: string) =>
  record("question:" + id, "question", { prompt, type: "numeric" }, draft);

async function compare(previous: ContentRecord[][], current: ContentRecord[]) {
  const parent = resolve(process.env.PE_ADMIN_STORE ?? ".content-store");
  await mkdir(parent, { recursive: true });
  const folder = await mkdtemp(join(parent, "unit-production-"));
  async function* prior() {
    for (const [index, records] of previous.entries())
      yield { id: "fixture-" + index, batch: batch(...records) };
  }
  try {
    return await compareProductionBatches(
      folder,
      registry(),
      { id: "current", batch: batch(...current) },
      prior(),
    );
  } finally {
    await rmdir(folder);
  }
}

it("checks exact dependencies and global duplicates without retaining unrelated content", async () => {
  const prerequisite = record(
    "concept:fixture-root",
    "concept",
    { summary: "Fixture" },
    draft,
  );
  const unrelated = question("unrelated", "Find 5 items.");
  const current = question("current", "Find 7 items.");
  current.links = [ref("concept", prerequisite)];
  const result = await compare([[prerequisite, unrelated]], [current]);
  expect(result.comparedQuestions).toBe(2);
  expect(result.numericPatternCandidates).toBe(1);
  expect(result.exactDuplicates).toBe(0);
  expect(result.registry.records.map((row) => row.id).sort()).toEqual(
    [current.id, prerequisite.id].sort(),
  );
  const exact = await compare(
    [[unrelated]],
    [question("exact", "Find 5 items.")],
  );
  expect(exact.exactDuplicates).toBe(1);
  await expect(compare([], [current])).rejects.toThrow("MISSING_REFERENCE");
});

it("rejects repeated exact revisions and checks current signatures after a new revision", async () => {
  const first = question("first", "Find a value.");
  await expect(compare([[first]], [first])).rejects.toThrow(
    "duplicate content/provenance",
  );
  const second = addRevision(first, {
    data: { prompt: "Explain a different value.", type: "numeric" },
  });
  const duplicate = question("duplicate", "Find a value.");
  const result = await compare([[first]], [second, duplicate]);
  expect(result.comparedQuestions).toBe(3);
  expect(result.comparedLogicalQuestions).toBe(2);
  expect(result.exactDuplicates).toBe(0);
  expect(
    result.registry.records
      .filter(({ id }) => id === first.id)
      .map(({ revision }) => revision),
  ).toEqual([1, 2]);
});

it("keeps earlier exact answer and media dependencies in a revised question without adding an independent item", async () => {
  const illustration = record(
    "diagram:revision-media",
    "diagram",
    {
      alt: "A row of three objects",
      description: "Three objects for a synthetic question",
    },
    draft,
  );
  const answer = record(
    "answer:revision-media",
    "answer",
    { response: "3" },
    draft,
  );
  const first = record(
    "question:revision-media",
    "question",
    {
      prompt: "Count the illustrated objects.",
      type: "numeric",
      practice: { level: 1, difficulty: "introductory" },
    },
    { ...draft, links: [ref("answer", answer)] },
  );
  const revised = addRevision(first, {
    links: [...first.links, ref("media", illustration)],
  });
  const result = await compare([[first, answer, illustration]], [revised]);
  expect(result.comparedQuestions).toBe(2);
  expect(result.comparedLogicalQuestions).toBe(1);
  expect(result.exactDuplicates).toBe(0);
  const view = result.registry.records.map((row) => ({
    ...row,
    fingerprint: fingerprint(row),
    sources: [],
  }));
  const fixed = buildBank(view, "2026-02-01").fixed;
  expect(fixed).toHaveLength(1);
  expect(fixed[0]?.row.key).toEqual({ id: first.id, revision: 2 });
  expect(fixed[0]?.media.map(({ id, revision }) => ({ id, revision }))).toEqual(
    [{ id: illustration.id, revision: 1 }],
  );
  expect(
    result.registry.records.find(
      (row) => row.id === first.id && row.revision === 1,
    ),
  ).toEqual(first);
  expect(revised.links[0]).toEqual(ref("answer", answer));
});

it("finds number-only lexical variants across batches and keeps other languages separate", async () => {
  const parent = resolve(process.env.PE_ADMIN_STORE ?? ".content-store");
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, "unit-similarity-"));
  const previous = question(
    "prior",
    "Find the total of 5 objects and 7 objects.",
  );
  const foreign = {
    ...question("foreign", "Find the total of 5 objects and 7 objects."),
    locale: "ko",
  };
  const current = question(
    "similar",
    "Find the total of 2 objects and 9 objects.",
  );
  const entries = [];
  const files = [];
  let report: string | undefined;
  try {
    for (const [index, records] of [[previous, foreign], [current]].entries()) {
      const id = "dev21-batch-0" + (index + 1);
      const folder = join(root, id.slice(6));
      await mkdir(folder);
      const file = join(folder, "registration.json");
      const bytes = JSON.stringify(batch(...records));
      await writeFile(file, bytes, { flag: "wx" });
      files.push(file);
      entries.push({ id, sha256: sha256(bytes) });
    }
    const result = await checkProductionSimilarity(
      root,
      entries,
      "dev21-batch-02",
    );
    report = result.candidateFile;
    expect(result.priorQuestions).toBe(2);
    expect(result.newQuestions).toBe(1);
    expect(result.candidateCount).toBe(1);
    expect(JSON.parse(await readFile(report, "utf8"))).toMatchObject({
      question: current.id,
      prior: previous.id,
      score: 1,
    });
  } finally {
    if (report) {
      await unlink(report);
      await rmdir(dirname(report));
    }
    for (const file of files) {
      await unlink(file);
      await rmdir(dirname(file));
    }
    await rmdir(root);
  }
});
