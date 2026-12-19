import assert from "node:assert/strict";
import { parseArgs } from "node:util";
import { checkedDirectory } from "../packages/content-schema/src/snapshot.ts";
import { batchLimit } from "../packages/content-schema/src/editorial.ts";
import { record, registry } from "../tests/fixtures/content-engine.ts";
import { compareProductionBatches } from "./production-comparison.ts";

const { values } = parseArgs({
  options: {
    records: { type: "string", default: "20000" },
    "batch-size": { type: "string", default: "100" },
    "inject-duplicate": { type: "boolean" },
  },
});
const quantity = Number(values.records);
const batchSize = Number(values["batch-size"]);
assert.ok(Number.isSafeInteger(quantity) && quantity > 1);
assert.ok(
  Number.isSafeInteger(batchSize) &&
    batchSize > 0 &&
    batchSize <= quantity &&
    batchSize <= batchLimit,
);

// Alphabetic identities distinguish the fixture prompts even after numeric
// normalization. The intentionally duplicated prompt is an optional test case.
function code(value: number) {
  let result = "";
  for (
    let index = value;
    index > 0 || result.length < 5;
    index = Math.floor(index / 26)
  ) {
    result += String.fromCharCode(97 + (index % 26));
  }
  return result;
}
function batch(start: number) {
  return {
    records: Array.from(
      { length: Math.min(batchSize, quantity - start) },
      (_, offset) => {
        const id = start + offset;
        const stem =
          values["inject-duplicate"] && id === quantity - 1
            ? code(0)
            : code(id);
        // These test records enter only the disposable production-comparison index.
        return record(
          "question:fixture-" + code(id),
          "question",
          {
            prompt: `Synthetic fixture ${stem} for disk comparison`,
            type: "numeric",
          },
          { origin: "authored" },
        );
      },
    ),
    sources: [],
    rights: [],
    licenses: [],
  };
}
const last = Math.floor((quantity - 1) / batchSize) * batchSize;
async function* prior() {
  for (let start = 0; start < last; start += batchSize)
    yield { id: "fixture-batch-" + start, batch: batch(start) };
}
const folder = await checkedDirectory(".content-store", true);
const start = performance.now();
const result = await compareProductionBatches(
  folder,
  registry(),
  { id: "synthetic-last", batch: batch(last) },
  prior(),
);
assert.equal(result.comparedQuestions, quantity);
assert.equal(
  result.exactDuplicates,
  Number(Boolean(values["inject-duplicate"])),
);
assert.equal(
  result.numericPatternCandidates,
  Number(Boolean(values["inject-duplicate"])),
);
assert.equal(result.peakClosureRecords, batchSize);
console.log(
  JSON.stringify({
    syntheticOnly: true,
    records: quantity,
    batches: Math.ceil(quantity / batchSize),
    recordsPerBatch: batchSize,
    peakClosureRecords: result.peakClosureRecords,
    exactDuplicates: result.exactDuplicates,
    numericPatternCandidates: result.numericPatternCandidates,
    milliseconds: Math.round(performance.now() - start),
    peakRssKiB: process.resourceUsage().maxRSS,
  }),
);
