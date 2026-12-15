import assert from "node:assert/strict";
import {
  encodeBackup,
  inspectBackup,
} from "../packages/progress-engine/src/backup.ts";
import { stamp, type RecordOf } from "../packages/progress-engine/src/model.ts";
import { Progress } from "../packages/progress-engine/src/progress.ts";
import { memoryStore } from "../packages/progress-engine/src/store.ts";
import { d1Accounts } from "../infrastructure/sync/account-repository.ts";
import {
  batchSize,
  type Mutation,
  type RemoteRecord,
} from "../infrastructure/sync/contracts.ts";
import { metered, type Usage } from "../infrastructure/sync/db.ts";
import { pull, push } from "../infrastructure/sync/repository.ts";
import { localD1 } from "./local-d1.ts";

const size = Number(process.argv[2] ?? 1000);
if (!Number.isSafeInteger(size) || size < 1 || size > 100_000)
  throw new Error("Choose a synthetic dataset of 1 through 100,000 records");
const now = Date.UTC(2026, 0, 1);
const { db, sqlite, close } = localD1();
const accounts = d1Accounts(db);
const account = (await accounts.identity("synthetic-review", true))!;
const owner = { account, session: crypto.randomUUID(), now };
await accounts.startSession(
  owner.session,
  {
    account,
    csrf: "synthetic-review",
    expires: now + 1,
    idleUntil: now + 1,
    freshUntil: 0,
  },
  undefined,
  now,
);
const createUsage = (): Usage => ({
  requests: 0,
  rowsRead: 0,
  rowsWritten: 0,
  databaseMs: 0,
  incomingBytes: 0,
  outgoingBytes: 0,
  duplicates: 0,
  retries: 0,
  conflicts: 0,
});
async function measure<T>(work: (usage: Usage) => Promise<T>) {
  const usage = createUsage();
  const start = performance.now();
  const cpu = process.cpuUsage();
  const output = await work(usage);
  const spent = process.cpuUsage(cpu);
  return {
    output,
    wallMs: performance.now() - start,
    nodeCpuMs: (spent.user + spent.system) / 1000,
    ...usage,
  };
}
const encoder = new TextEncoder();
const input = (index: number): Mutation => {
  const id = "note:synthetic-" + index;
  const record: RecordOf<"note"> = {
    ...stamp({}, now + index, "UTC"),
    id,
    kind: "note",
    title: "DEV-14 synthetic",
    body: "Generated test data",
    tags: [],
    created: now,
  };
  return { id, event: crypto.randomUUID(), base: 0, record };
};
const first = await measure(async (usage) => {
  const counter = metered(db, usage);
  for (let start = 0; start < size; start += batchSize) {
    const events = Array.from(
      { length: Math.min(batchSize, size - start) },
      (_, index) => input(index + start),
    );
    const result = await push(counter, owner, events, usage);
    assert.equal(
      result.every(({ status }) => status === "applied"),
      true,
    );
    usage.incomingBytes += encoder.encode(
      JSON.stringify({ version: 1, confirm: true, events }),
    ).length;
    usage.requests++;
  }
});
const edit = {
  ...input(0),
  record: {
    ...input(0).record!,
    body: "Edited data",
    revision: 2,
  } as RecordOf<"note">,
  base: 1,
};
const changed = await measure((usage) =>
  push(metered(db, usage), owner, [edit], usage),
);
const replay = await measure((usage) =>
  push(metered(db, usage), owner, [edit], usage),
);
const conflict = await measure((usage) =>
  push(
    metered(db, usage),
    owner,
    [
      {
        ...edit,
        event: crypto.randomUUID(),
        record: {
          ...(edit.record as RecordOf<"note">),
          body: "Other device edit",
        },
      },
    ],
    usage,
  ),
);
const deletion = await measure(async (usage) => {
  const source = metered(db, usage);
  await push(
    source,
    owner,
    [{ id: edit.id, event: crypto.randomUUID(), base: 2, record: null }],
    usage,
  );
  return (await pull(source, owner, size + 1)).records[0]?.record;
});
const exportData = await measure(async (usage) => {
  let cursor = 0;
  let pinned: number | undefined;
  const records: RemoteRecord[] = [];
  const source = metered(db, usage);
  for (;;) {
    const page = await pull(source, owner, cursor, pinned);
    usage.requests++;
    usage.outgoingBytes += encoder.encode(JSON.stringify(page)).length;
    cursor = page.cursor;
    pinned = page.snapshot;
    records.push(...page.records);
    if (!page.more) break;
  }
  assert.equal(records.length, size);
  const data = await encodeBackup(
    records.flatMap(({ record }) => (record ? [record] : [])),
  );
  return new Blob([data]);
});
const restored = await measure(async () => {
  const output = await Progress.open(memoryStore());
  const { records } = await inspectBackup(exportData.output);
  return (await output.importRows(records, false)).inserted;
});
const pageBytes =
  Number(sqlite.prepare("PRAGMA page_count").get()?.page_count) *
  Number(sqlite.prepare("PRAGMA page_size").get()?.page_size);
console.log(
  JSON.stringify({
    size,
    node: process.version,
    pageBytes,
    maxRssKiB: process.resourceUsage().maxRSS,
    first,
    changed: { ...changed, output: changed.output[0]?.status },
    replay: { ...replay, output: replay.output[0]?.status },
    conflict: { ...conflict, output: conflict.output[0]?.status },
    deletion,
    exportData: { ...exportData, output: exportData.output.size },
    restored,
  }),
);
close();
