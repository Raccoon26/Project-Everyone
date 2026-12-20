import assert from "node:assert/strict";
import { createAccountService } from "../infrastructure/account/service.ts";
import { digest, token } from "../infrastructure/account/http.ts";
import {
  d1Accounts,
  purgeClosedAccount,
} from "../infrastructure/sync/account-repository.ts";
import { syncApi } from "../infrastructure/sync/api.ts";
import {
  syncPath,
  type ChangePage,
  type Mutation,
  type Receipt,
} from "../infrastructure/sync/contracts.ts";
import { metered, type Usage } from "../infrastructure/sync/db.ts";
import { stamp, type RecordOf } from "../packages/progress-engine/src/model.ts";
import { localD1 } from "./local-d1.ts";

const origin = "http://127.0.0.1:4377";
const sizes = process.argv.slice(2).map(Number);
if (!sizes.length) sizes.push(10, 100, 1000);
if (sizes.some((size) => ![10, 100, 1000].includes(size)))
  throw new Error("Use 10, 100 or 1000 synthetic accounts");
const zero = (): Usage => ({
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
const percentile = (values: number[], p: number) =>
  [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1];
const rounded = (value: number) => Math.round(value * 100) / 100;

for (const size of sizes) {
  const local = localD1();
  const usage = zero();
  const db = metered(local.db, usage);
  const accounts = d1Accounts(db);
  let now = Date.UTC(2026, 5, 15);
  const service = createAccountService(
    origin,
    {
      authorization: () => new URL(origin),
      exchange: async () => {
        throw new Error("External sign-in is outside this synthetic test");
      },
    },
    {
      loopbackReview: true,
      store: accounts,
      sync: syncApi(db, usage),
      now: () => now,
    },
  );
  const requests: number[] = [];
  async function member(index: number) {
    const account = (await accounts.identity(
      "dev23-synthetic-" + index,
      true,
    ))!;
    const raw = token(),
      csrf = token(),
      session = await digest(raw);
    assert(
      await accounts.startSession(
        session,
        {
          account,
          csrf,
          expires: now + 240000,
          idleUntil: now + 180000,
          freshUntil: now + 60000,
        },
        undefined,
        now,
      ),
    );
    return { account, cookie: "pe_session=" + raw, csrf, session, index };
  }
  type Member = Awaited<ReturnType<typeof member>>;
  async function call(
    owner: Member,
    route: string,
    body: object,
    extra: HeadersInit = {},
    expected = 200,
  ) {
    const start = performance.now();
    const headers = new Headers({
      "Content-Type": "application/json",
      Origin: origin,
      Cookie: owner.cookie,
      "X-Account-CSRF": owner.csrf,
      "X-Account-Target": owner.account,
    });
    new Headers(extra).forEach((value, key) => headers.set(key, value));
    const path = route === "delete" ? "/api/account/" : syncPath;
    usage.requests++;
    const result = await service(
      new Request(origin + path + route, {
        method: "POST",
        headers,
        body: JSON.stringify({ version: 1, confirm: true, ...body }),
      }),
    );
    const data = await result.json();
    requests.push(performance.now() - start);
    assert.equal(result.status, expected, JSON.stringify(data));
    return data;
  }
  const id = "note:dev23-shared";
  const note = (
    owner: Member,
    revision: number,
    suffix: string,
  ): RecordOf<"note"> => ({
    ...stamp(
      {
        discipline:
          "discipline:" + String((owner.index % 22) + 1).padStart(2, "0"),
        level: owner.index % 10,
      },
      now,
      "UTC",
      revision,
    ),
    id,
    kind: "note",
    body: `Synthetic account ${owner.index} ${suffix}`,
    title: "Replay fixture",
    tags: [],
    created: now,
  });
  const change = (record: Mutation["record"], base: number): Mutation => ({
    id,
    event: crypto.randomUUID(),
    record,
    base,
  });
  const upload = async (owner: Member, entry: Mutation, retry = 0) =>
    (
      (await call(owner, "push", { events: [entry], retry })) as {
        receipts: Receipt[];
      }
    ).receipts[0]!;
  try {
    const setupStart = performance.now();
    const members: Member[] = [];
    for (let i = 0; i < size; i++) members.push(await member(i));
    const setupMs = performance.now() - setupStart;
    const setupUsage = { ...usage };
    Object.assign(usage, zero());
    const start = performance.now(),
      cpu = process.cpuUsage();
    await Promise.all(
      members.map(async (owner) => {
        const initial = change(note(owner, 1, "first"), 0);
        const replay = await Promise.all([
          upload(owner, initial),
          upload(owner, initial, 1),
        ]);
        assert(replay.every((receipt) => receipt.status === "applied"));
        assert.equal(replay.filter((receipt) => receipt.duplicate).length, 1);
        const first = (await call(owner, "pull", { cursor: 0 })) as ChangePage;
        assert.equal(first.records.length, 1);
        assert.equal(
          (first.records[0]!.record as RecordOf<"note">).body,
          note(owner, 1, "first").body,
        );
        const edits = await Promise.all([
          upload(owner, change(note(owner, 2, "edit A"), 1)),
          upload(owner, change(note(owner, 2, "edit B"), 1)),
        ]);
        assert.deepEqual(edits.map((receipt) => receipt.status).sort(), [
          "applied",
          "conflict",
        ]);
        const exported = (await call(owner, "export", {
          cursor: 0,
        })) as ChangePage;
        assert.equal(exported.records.length, 1);
        const current = exported.records[0]!;
        assert.equal(current.version, 2);
        assert(
          [
            note(owner, 2, "edit A").body,
            note(owner, 2, "edit B").body,
          ].includes((current.record as RecordOf<"note">).body),
        );
        const removed = await upload(owner, change(null, 2));
        assert.equal(removed.status, "applied");
        const delta = (await call(owner, "pull", {
          cursor: exported.cursor,
        })) as ChangePage;
        assert.equal(delta.records[0]?.record, null);
      }),
    );
    const wallMs = performance.now() - start;
    const deltaCpu = process.cpuUsage(cpu);
    const workload = { ...usage };
    const p50 = rounded(percentile(requests, 0.5)!);
    const p95 = rounded(percentile(requests, 0.95)!);
    const p99 = rounded(percentile(requests, 0.99)!);
    const a = members[0]!,
      b = members[1]!;
    await call(
      a,
      "pull",
      { cursor: 0 },
      { "X-Account-Target": b.account },
      409,
    );
    await call(a, "pull", { cursor: 0 }, { "X-Account-CSRF": token() }, 403);
    await call(
      a,
      "pull",
      { cursor: 0 },
      { Origin: "https://invalid.example" },
      403,
    );
    await call(a, "pull", { cursor: -1 }, {}, 400);
    const beforeDelete = { ...usage };
    await call(a, "delete", { confirm: "delete", account: a.account });
    assert(await purgeClosedAccount(db, now));
    await call(a, "pull", { cursor: 0 }, {}, 401);
    assert(await accounts.active(b.session, now));
    const deletion = {
      readRows: usage.rowsRead - beforeDelete.rowsRead,
      writtenRows: usage.rowsWritten - beforeDelete.rowsWritten,
      requests: usage.requests - beforeDelete.requests,
    };
    now += 300000;
    await call(b, "pull", { cursor: 0 }, {}, 401);
    assert.equal(
      local.sqlite.prepare("PRAGMA integrity_check").get()?.integrity_check,
      "ok",
    );
    const pageBytes =
      Number(local.sqlite.prepare("PRAGMA page_count").get()?.page_count) *
      Number(local.sqlite.prepare("PRAGMA page_size").get()?.page_size);
    console.log(
      JSON.stringify({
        syntheticAccounts: size,
        concurrentScenarios: size,
        setupMs: rounded(setupMs),
        setupUsage,
        wallMs: rounded(wallMs),
        nodeCpuMs: rounded((deltaCpu.user + deltaCpu.system) / 1000),
        p50,
        p95,
        p99,
        requestsPerSecond: rounded(workload.requests / (wallMs / 1000)),
        workload,
        deletion,
        pageBytes,
        maxRssKiB: process.resourceUsage().maxRSS,
        scope:
          "one local SQLite binding; returned rows and changes, no remote load",
      }),
    );
    if (size === 1000)
      console.log(
        JSON.stringify({
          modeledAccounts: 10000,
          sourceAccounts: 1000,
          requests: workload.requests * 10,
          returnedRows: workload.rowsRead * 10,
          writtenRows: workload.rowsWritten * 10,
          incomingBytes: workload.incomingBytes * 10,
          outgoingBytes: workload.outgoingBytes * 10,
          scope:
            "linear operation-count estimate; latency, CPU and cloud concurrency unmeasured",
        }),
      );
  } finally {
    local.close();
  }
}
