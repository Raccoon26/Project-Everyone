import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { isolatedPlan } from "./prepare-isolated-validation.ts";
import { stamp } from "../packages/progress-engine/src/model.ts";
import { reserveRemoteRun } from "./isolation-budget.ts";
import { budgetedFetch } from "./isolation-gateway.ts";

const origin = process.env.PE_ISOLATED_ORIGIN ?? "";
const url = new URL(origin);
assert(
  url.origin === origin &&
    url.protocol === "https:" &&
    url.hostname.startsWith(isolatedPlan.worker + ".") &&
    /^[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/u.test(url.hostname),
);
const root = await realpath(
  resolve(import.meta.dirname, "../.git/dev27-runtime"),
);
assert(root.startsWith(resolve(import.meta.dirname, "..") + sep));
const credentials = JSON.parse(
  await readFile(join(root, "isolated-credentials.json"), "utf8"),
);
assert(credentials.expires > Date.now());
const assetsOnly = process.argv.includes("--assets");
const plannedD1 = assetsOnly
  ? { reads: 0, writes: 0 }
  : { reads: 800, writes: 300 };
const run = reserveRemoteRun(
  join(root, "remote-budget.sqlite"),
  origin,
  assetsOnly ? (process.argv.includes("--all-assets") ? 360 : 32) : 40,
  plannedD1,
);
let requests = 0,
  reads = 0,
  writes = 0,
  databaseMs = 0;
const timings: number[] = [];

async function request(
  path: string,
  init: RequestInit = {},
  authorized = true,
  redirect = false,
) {
  assert(path.startsWith("/") && new URL(path, origin).origin === origin);
  requests++;
  const headers = new Headers(init.headers);
  if (authorized) headers.set("Authorization", credentials.authorization);
  const start = performance.now();
  const result = await budgetedFetch(
    run,
    origin,
    path,
    !authorized
      ? "authentication"
      : redirect
        ? "redirect"
        : path.startsWith("/api/")
          ? "api"
          : "asset",
    { ...init, headers },
  );
  readings(result);
  timings.push(performance.now() - start);
  return result;
}
function readings(result: Response) {
  reads += Number(result.headers.get("X-PE-D1-Reads") ?? 0);
  writes += Number(result.headers.get("X-PE-D1-Writes") ?? 0);
  databaseMs += Number(result.headers.get("X-PE-D1-Ms") ?? 0);
  assert(reads <= plannedD1.reads && writes <= plannedD1.writes);
  assert.equal(result.headers.get("Cache-Control"), "private, no-store");
}

const measured = (values: number[]) => {
  const ordered = [...values].sort((a, b) => a - b);
  return {
    p50: ordered[Math.ceil(ordered.length * 0.5) - 1],
    p95: ordered[Math.ceil(ordered.length * 0.95) - 1],
  };
};

let passed = false;
try {
  if (process.argv.includes("--assets")) {
    const manifest = JSON.parse(
      await readFile(join(root, "product-upload.json"), "utf8"),
    ).artifact;
    for (const path of [
      "/",
      "/en/",
      "/service-worker.js",
      "/search-data/catalog.json",
      "/api/account/session",
      "/packed-assets/active.json",
    ]) {
      const result = await request(path, {}, false);
      assert.equal(result.status, 401);
      await result.arrayBuffer();
    }
    const before = timings.length;
    const sample: typeof manifest.files = process.argv.includes("--all-assets")
      ? manifest.files
      : manifest.files
          .filter(
            (item: { path: string }) =>
              [
                "index.html",
                "en/index.html",
                "service-worker.js",
                "search-data/catalog.json",
                "app.webmanifest",
                "app-icon-192.png",
                "404.html",
              ].includes(item.path) || item.path.startsWith("_astro/"),
          )
          .slice(0, 12);
    for (let i = 0; i < sample.length; i += 4) {
      await Promise.all(
        sample
          .slice(i, i + 4)
          .map(
            async (item: { path: string; bytes: number; sha256: string }) => {
              const path = "/" + item.path.replace(/(^|\/)index\.html$/u, "$1");
              let result = await request(path);
              if (result.status === 307 || result.status === 308) {
                const location = new URL(
                  result.headers.get("Location") ?? "",
                  origin + path,
                );
                assert.equal(location.origin, origin);
                assert.notEqual(location.pathname, path);
                await result.arrayBuffer();
                result = await request(
                  location.pathname + location.search,
                  {},
                  true,
                  true,
                );
              }
              assert.equal(result.status, 200, path);
              const bytes = Buffer.from(await result.arrayBuffer());
              assert.equal(bytes.length, item.bytes, path);
              assert.equal(
                createHash("sha256").update(bytes).digest("hex"),
                item.sha256,
                path,
              );
            },
          ),
      );
    }
    console.log(
      JSON.stringify({
        mode: "remote-static",
        files: sample.length,
        candidateFiles: manifest.totalFiles,
        bytes: sample.reduce(
          (sum: number, item: { bytes: number }) => sum + item.bytes,
          0,
        ),
        sha256: manifest.digest,
        requests,
        unauthorized: before,
        latencyMs: measured(timings.slice(before)),
        errors: 0,
      }),
    );
  } else if (process.argv.includes("--sync")) {
    const [first, second] = credentials.accounts;
    const session = async (owner: typeof first) =>
      request("/api/account/session", {
        headers: { Cookie: "__Host-pe_session=" + owner.raw },
      });
    const action = (
      owner: typeof first,
      path: string,
      body: Record<string, unknown>,
      overrides: HeadersInit = {},
    ) => {
      const headers = new Headers({
        Origin: origin,
        Cookie: "__Host-pe_session=" + owner.raw,
        "X-Account-CSRF": owner.csrf,
        "X-Account-Target": owner.id,
        "Content-Type": "application/json",
      });
      new Headers(overrides).forEach((value, key) => headers.set(key, value));
      return request("/api/account/" + path, {
        method: "POST",
        headers,
        body: JSON.stringify({ version: 1, confirm: true, ...body }),
      });
    };
    const firstStatus = await session(first);
    assert.equal(firstStatus.status, 200);
    assert.equal((await firstStatus.json()).account, first.id);
    assert.equal((await (await session(second)).json()).account, second.id);
    const id = crypto.randomUUID(),
      event = crypto.randomUUID();
    const mutation = {
      event,
      id,
      base: 0,
      record: {
        ...stamp({}, Date.now(), "UTC"),
        kind: "note",
        id,
        title: "Synthetic DEV-27",
        body: "Sample isolated record",
        tags: [],
        created: Date.now(),
      },
    };
    assert.equal(
      (
        await action(
          first,
          "sync/push",
          { events: [mutation] },
          { "X-Account-CSRF": "invalid" },
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await action(
          first,
          "sync/push",
          { events: [mutation] },
          { Origin: "https://foreign.invalid" },
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await action(
          first,
          "sync/pull",
          { cursor: 0 },
          { "X-Account-Target": second.id },
        )
      ).status,
      409,
    );
    assert.equal(
      (await action(first, "sync/push", { events: [mutation], retry: 3 }))
        .status,
      400,
    );
    assert.equal(
      (await action(first, "sync/push", { events: [mutation], confirm: false }))
        .status,
      400,
    );
    const readOnly = process.argv.includes("--read-only");
    const pushed = await action(first, "sync/push", { events: [mutation] });
    if (readOnly) {
      assert.equal(pushed.status, 503);
      assert.equal(pushed.headers.get("Retry-After"), "120");
      assert.equal(
        (await action(first, "sync/pull", { cursor: 0 })).status,
        200,
      );
    } else {
      assert.equal(pushed.status, 200);
      const receipt = await pushed.json();
      assert.equal(receipt.receipts[0].status, "applied");
      const retry = await action(first, "sync/push", {
        events: [mutation],
        retry: 1,
      });
      const retried = (await retry.json()).receipts[0];
      assert.equal(retried.status, receipt.receipts[0].status);
      assert.equal(retried.version, receipt.receipts[0].version);
      assert.equal(retried.duplicate, true);
      const own = await action(first, "sync/pull", { cursor: 0 });
      assert.equal(own.status, 200);
      const ownBody = await own.json();
      assert(JSON.stringify(ownBody).includes(id));
      const other = await action(second, "sync/pull", { cursor: 0 });
      assert.equal(other.status, 200);
      assert(!JSON.stringify(await other.json()).includes(id));
      const exported = await action(first, "sync/export", { cursor: 0 });
      assert.equal(exported.status, 200);
      assert(JSON.stringify(await exported.json()).includes(id));
      const conflict = await action(first, "sync/push", {
        events: [
          {
            ...mutation,
            event: crypto.randomUUID(),
            record: { ...mutation.record, body: "Conflicting sample" },
          },
        ],
      });
      assert.equal((await conflict.json()).receipts[0].status, "conflict");
      const changed = await action(first, "sync/push", {
        events: [
          {
            ...mutation,
            event: crypto.randomUUID(),
            base: 1,
            record: {
              ...mutation.record,
              ...stamp({}, Date.now(), "UTC", 2),
              body: "Changed synthetic note",
            },
          },
        ],
      });
      assert.equal((await changed.json()).receipts[0].version, 2);
      const tombstone = await action(first, "sync/push", {
        events: [{ id, event: crypto.randomUUID(), base: 2, record: null }],
      });
      assert.equal((await tombstone.json()).receipts[0].version, 3);
      const delta = await action(first, "sync/pull", {
        cursor: ownBody.cursor,
      });
      assert(
        (await delta.json()).records.some(
          (row: { id: string; record: unknown; version: number }) =>
            row.id === id && row.record === null && row.version === 3,
        ),
      );
      assert.equal((await action(first, "logout", {})).status, 200);
      assert.equal((await (await session(first)).json()).account, null);
      assert.equal(
        (
          await action(second, "delete", {
            confirm: "delete",
            account: second.id,
          })
        ).status,
        200,
      );
      assert.equal((await (await session(second)).json()).account, null);
    }
    console.log(
      JSON.stringify({
        mode: readOnly ? "remote-read-only" : "remote-synthetic-sync",
        requests,
        reads,
        writes,
        databaseMs,
        latencyMs: measured(timings),
        errors: 0,
        actualGoogleLogin: false,
      }),
    );
  } else throw new Error("Select --assets or --sync");
  passed = true;
} finally {
  run.finish(passed);
  console.log(
    JSON.stringify({
      stage: process.env.PE_ISOLATION_STAGE,
      passed,
      clientAttempts: requests,
      reads,
      writes,
    }),
  );
}
