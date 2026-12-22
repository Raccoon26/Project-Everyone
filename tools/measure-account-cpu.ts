import assert from "node:assert/strict";
import worker from "../infrastructure/sync/worker.ts";
import { d1Accounts } from "../infrastructure/sync/account-repository.ts";
import { digest, token } from "../infrastructure/account/http.ts";
import { localD1 } from "./local-d1.ts";
import { projectCloudflareAccountId } from "./cloudflare-account.ts";

// Isolated in-memory SQLite rehearsal. Process CPU includes Node and SQLite;
// it is not provider CPU, network latency, or actual Google authentication.
const primary = localD1();
const journal = localD1(":memory:", "journal");
const origin = "https://account-cpu.example";
const raw = token(),
  csrf = token(),
  setup = token();
const now = Date.now();
const store = d1Accounts(primary.db, journal.db);
const created = await store.signIn(
  await digest("synthetic-cpu-review"),
  await digest(raw),
  { csrf, expires: now + 3600000, idleUntil: now + 1800000, freshUntil: 0 },
  now,
  { secret: await digest(setup), expires: now + 3600000 },
);
assert(created);
const account = (await store.active(await digest(raw), now))!.account;
const env = {
  DB: primary.db,
  DELETION_JOURNAL: journal.db,
  PUBLIC_ORIGIN: origin,
  CLOUDFLARE_ACCOUNT_ID: projectCloudflareAccountId,
  SYNC_ENABLED: "1",
  SYNC_READ_ONLY: "1",
  GOOGLE_CLIENT_ID: "synthetic.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "synthetic-only",
  PASSKEY_ENABLED: "1",
  SYNC_RATE: {
    async limit() {
      return { success: true };
    },
  },
};
const cookie = `__Host-pe_session=${raw}; __Host-pe_setup=${setup}`;
const headers = {
  cookie,
  origin,
  "content-type": "application/json",
  "x-account-csrf": csrf,
  "x-account-target": account,
};
const post = (
  route: string,
  body: unknown,
  extra: Record<string, string> = {},
) =>
  new Request(origin + "/api/account/" + route, {
    method: "POST",
    headers: { ...headers, ...extra },
    body: JSON.stringify(body),
  });
const samples = [
  {
    name: "guest-session",
    make: () => new Request(origin + "/api/account/session"),
    status: 200,
  },
  {
    name: "authenticated-session-and-security-status",
    make: () =>
      new Request(origin + "/api/account/session", { headers: { cookie } }),
    status: 200,
  },
  {
    name: "sync-pull-empty",
    make: () => post("sync/pull", { version: 1, confirm: true, cursor: 0 }),
    status: 200,
  },
  {
    name: "sync-write-disabled",
    make: () => post("sync/push", { version: 1, confirm: true, events: [] }),
    status: 503,
  },
  {
    name: "csrf-origin-rejected",
    make: () => post("sync/pull", {}, { origin: "https://invalid.example" }),
    status: 403,
  },
  {
    name: "passkey-register-options",
    make: () => post("security/register/start", { account }),
    status: 200,
  },
];
const quantile = (values: number[], p: number) =>
  [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1]!;
try {
  const results = [];
  for (const sample of samples) {
    const cpu: number[] = [],
      wall: number[] = [];
    let before = process.cpuUsage();
    for (let i = 0; i < 1020; i++) {
      const request = sample.make(),
        clock = performance.now();
      const result = await worker.fetch(request, env);
      assert.equal(result.status, sample.status, sample.name);
      await result.arrayBuffer();
      if (i < 20) continue;
      wall.push(performance.now() - clock);
      if ((i - 19) % 100 === 1) before = process.cpuUsage();
      if ((i - 19) % 100 === 0) {
        const elapsed = process.cpuUsage(before);
        cpu.push((elapsed.user + elapsed.system) / 1000 / 99);
      }
    }
    results.push({
      route: sample.name,
      samples: wall.length,
      cpuGroupMeanMs: cpu.reduce((a, b) => a + b, 0) / cpu.length,
      cpuGroupP95Ms: quantile(cpu, 0.95),
      wallMs: {
        p50: quantile(wall, 0.5),
        p95: quantile(wall, 0.95),
        p99: quantile(wall, 0.99),
      },
    });
  }
  console.log(
    JSON.stringify(
      {
        environment: process.platform,
        node: process.version,
        memory: process.resourceUsage().maxRSS,
        method:
          "sequential process CPU averaged over the last 99 calls of each of 10 groups of 100, in-memory SQLite, 20 warmups per route; Windows clock resolution precludes per-request CPU quantiles",
        results,
      },
      null,
      2,
    ),
  );
} finally {
  primary.close();
  journal.close();
}
