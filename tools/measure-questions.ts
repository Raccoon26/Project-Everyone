import {
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sha256 } from "../packages/content-schema/src/canonical.ts";
import { validateRegistry } from "../packages/content-schema/src/validation.ts";
import { buildBank } from "../packages/assessment-engine/src/bank.ts";
import type {
  BankCatalog,
  IndexPage,
  Locator,
  Selection,
} from "../packages/assessment-engine/src/contracts.ts";
import {
  generate,
  prepareRule,
} from "../packages/assessment-engine/src/generate.ts";
import { selectQuestions } from "../packages/assessment-engine/src/session.ts";
import { record, ref, registry } from "../tests/fixtures/content-engine.ts";
import { fileURLToPath } from "node:url";

const count = Number(process.argv[2] ?? "20000");
const seedCount = Number(process.argv[3] ?? "512");
if (
  ![20_000, 200_000].includes(count) ||
  !Number.isInteger(seedCount) ||
  seedCount < 1 ||
  seedCount > 4096
)
  throw new Error("Choose 20000 or 200000 records and 1–4096 test seeds");
const temporary = await mkdtemp(join(tmpdir(), "project-everyone-bank-"));
const build = fileURLToPath(
  new URL("../apps/web/dist-question-review/", import.meta.url),
);
const block = 1000;
const pageSize = 64;
const catalogs: { path: string; digest: string; bytes: number }[] = [];
const round = (value: number) => Number(value.toFixed(3));

async function generation() {
  const browser = JSON.parse(
    await readFile(join(build, "question-bank", "catalog.json"), "utf8"),
  ) as BankCatalog;
  const pages = JSON.parse(
    await readFile(
      join(build, browser.indices.all!.directories[0]!.path),
      "utf8",
    ),
  ) as Locator[];
  const bank = JSON.parse(
    await readFile(join(build, pages[0]!.path), "utf8"),
  ) as IndexPage;
  const rules = [];
  for (const rule of bank.rules) {
    const config = await prepareRule(rule);
    const start = performance.now();
    const first = await generate(rule, 0, config);
    const singleMs = performance.now() - start;
    const unique = new Set<string>();
    let failures = 0;
    let hundredMs = 0;
    for (let seed = 0; seed < seedCount; seed++) {
      try {
        const instance = await generate(rule, seed, config);
        if (
          seed === 0 &&
          instance.replay.instanceId !== first.replay.instanceId
        )
          throw new Error("Reproduction mismatch");
        unique.add(instance.signature);
      } catch {
        failures++;
      }
      if (seed === 99) hundredMs = performance.now() - start;
    }
    rules.push({
      module: rule.data.module,
      validated: seedCount - failures,
      failures,
      distinct: unique.size,
      singleMs: round(singleMs),
      hundredMs: round(hundredMs),
    });
  }
  return rules;
}
function publicProjection(entry: ReturnType<typeof record>) {
  return { ...entry, fingerprint: "synthetic-scale", sources: [] };
}
try {
  let registrationMs = 0;
  let indexMs = 0;
  for (let base = 0; base < count; base += block) {
    const answer = record("answer:scale", "answer", {
      response: "Synthetic benchmark answer",
    });
    const unit = record("unit:scale-" + base, "unit", {
      summary: "Synthetic scale unit",
    });
    const questions = Array.from(
      { length: Math.min(block, count - base) },
      (_, offset) => {
        const id = base + offset;
        return record(
          "question:scale-" + id,
          "question",
          {
            prompt: "Synthetic independent fixture " + id,
            type: "numeric",
            practice: { level: id % 10, difficulty: "standard" },
          },
          { links: [ref("answer", answer), ref("unit", unit)] },
        );
      },
    );
    const startRegistration = performance.now();
    const checked = validateRegistry(registry([answer, unit, ...questions]));
    registrationMs += performance.now() - startRegistration;
    const startIndex = performance.now();
    const { fixed } = buildBank(
      checked.records.map(publicProjection),
      "2026-12-14",
    );
    if (fixed.length !== questions.length)
      throw new Error("Scale projection lost questions");
    for (let offset = 0; offset < fixed.length; offset += pageSize) {
      const path = join(temporary, String(catalogs.length) + ".json");
      const bytes = Buffer.from(
        JSON.stringify(
          fixed.slice(offset, offset + pageSize).map(({ row }) => row),
        ),
      );
      await writeFile(path, bytes);
      catalogs.push({ path, digest: sha256(bytes), bytes: bytes.length });
    }
    indexMs += performance.now() - startIndex;
  }
  const startLookup = performance.now();
  const target = catalogs[Math.floor(catalogs.length / 2)]!;
  const bytes = await readFile(target.path);
  if (sha256(bytes) !== target.digest)
    throw new Error("Scale shard integrity failed");
  const shard = JSON.parse(bytes.toString()) as Parameters<
    typeof selectQuestions
  >[0];
  const lookupMs = performance.now() - startLookup;
  const query: Selection = {
    unit: shard[0]!.facets.units[0]!.id,
    mode: "fixed",
    count: 20,
    seed: 42,
    shuffle: true,
  };
  const startSelection = performance.now();
  const result = await selectQuestions(shard, [], query);
  const selectionMs = performance.now() - startSelection;
  const startDedup = performance.now();
  const duplicates = await selectQuestions([...shard, ...shard], [], query);
  const duplicateSelectionMs = performance.now() - startDedup;
  if (
    result.results.length !== query.count ||
    duplicates.results.length !== query.count
  )
    throw new Error("Scale selection did not complete");
  const engines = await generation();
  const outputs = await readdir(build, {
    recursive: true,
    withFileTypes: true,
  });
  let files = 0;
  let outputBytes = 0;
  for (const file of outputs)
    if (file.isFile()) {
      files++;
      outputBytes += (await stat(join(file.parentPath, file.name))).size;
    }
  console.log(
    JSON.stringify(
      {
        count,
        seedCount,
        indexShards: catalogs.length,
        indexBytes: catalogs.reduce((total, file) => total + file.bytes, 0),
        registrationMs: round(registrationMs),
        indexMs: round(indexMs),
        lookupMs: round(lookupMs),
        selectionMs: round(selectionMs),
        duplicateSelectionMs: round(duplicateSelectionMs),
        maxRssKiB: process.resourceUsage().maxRSS,
        files,
        outputBytes,
        engines,
      },
      null,
      2,
    ),
  );
  if (engines.some(({ failures }) => failures)) process.exitCode = 1;
} finally {
  await rm(temporary, { recursive: true, force: true });
}
