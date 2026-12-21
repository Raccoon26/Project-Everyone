import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { digest, token } from "../infrastructure/account/http.ts";
import { metered } from "../infrastructure/sync/db.ts";
import { pull, push } from "../infrastructure/sync/repository.ts";
import { stamp } from "../packages/progress-engine/src/model.ts";
import { projectCloudflareAccountId } from "./cloudflare-account.ts";
import { migrations, migrationStatements } from "./local-d1.ts";

const app = resolve(process.env.PE_LOCAL_TOOLS ?? "");
const root = resolve(import.meta.dirname, "..");
if (!app.startsWith(root + sep) || app === root)
  throw new Error(
    "PE_LOCAL_TOOLS must select installed local tools under this repository",
  );
const state = resolve(
  process.env.PE_LOCAL_STATE ?? join(app, "sync-miniflare"),
);
if (!state.startsWith(root + sep))
  throw new Error("Use a local runtime under this repository");
const productionRehearsal = process.env.PE_PRODUCTION_REHEARSAL === "1";
await mkdir(state, { recursive: true });
const require = createRequire(join(app, "package.json"));
const { build } = require("esbuild");
const { Miniflare } = require("miniflare");
const worker = await build({
  entryPoints: [
    join(
      root,
      productionRehearsal
        ? "infrastructure/production-worker.ts"
        : "infrastructure/sync/worker.ts",
    ),
  ],
  bundle: true,
  format: "esm",
  target: "es2024",
  platform: "browser",
  write: false,
});
const origin = "https://sync-review.example";
const emulator = new Miniflare({
  host: "127.0.0.1",
  cf: productionRehearsal ? { country: "JP" } : false,
  resourcePersistencePath: state,
  resourceTmpPath: state,
  telemetry: { enabled: false },
  workers: [
    {
      config: {
        name: "dev14-review",
        compatibilityDate: "2026-12-08",
        manifest: {
          mainModule: "worker.js",
          modules: {
            "worker.js": { type: "esm", contents: worker.outputFiles[0].text },
          },
        },
        env: {
          DB: { type: "d1", id: "dev14-local-review", dev: { remote: false } },
          DELETION_JOURNAL: {
            type: "d1",
            id: "dev31-local-journal",
            dev: { remote: false },
          },
          PUBLIC_ORIGIN: { type: "text", value: origin },
          CLOUDFLARE_ACCOUNT_ID: {
            type: "text",
            value: projectCloudflareAccountId,
          },
          SYNC_ENABLED: { type: "text", value: "1" },
          PE_OPERATING_PROFILE: { type: "text", value: "Free" },
          PE_ACTUAL_SUBSCRIPTION: { type: "text", value: "Free" },
          PE_OPERATION_USAGE: {
            type: "text",
            value: JSON.stringify({
              observedAt: Date.now(),
              utcDay: new Date().toISOString().slice(0, 10),
              utcMonth: new Date().toISOString().slice(0, 7),
              daily: {
                requests: 0,
                cpuMs: 0,
                reads: 0,
                writes: 0,
                storageMB: 1,
                maxDatabaseMB: 1,
                databases: 1,
                staticFiles: 0,
                largestFileBytes: 0,
              },
              monthly: {
                requests: 0,
                cpuMs: 0,
                reads: 0,
                writes: 0,
                storageMB: 1,
                maxDatabaseMB: 1,
                databases: 1,
                staticFiles: 0,
                largestFileBytes: 0,
              },
            }),
          },
          LOCALE_ENABLED: { type: "text", value: "1" },
          GOOGLE_CLIENT_ID: {
            type: "text",
            value: "dev14-review.apps.googleusercontent.com",
          },
          GOOGLE_CLIENT_SECRET: { type: "text", value: "review-fixture-only" },
        },
      },
    },
  ],
});
try {
  if (productionRehearsal) {
    const locale = await emulator.dispatchFetch(
      origin + "/api/locale-bootstrap",
    );
    assert.equal(locale.status, 200);
    assert.deepEqual(await locale.json(), { country: "JP" });
    assert.equal(
      (await emulator.dispatchFetch(origin + "/api/unknown")).status,
      404,
    );
  }
  const db = await emulator.getD1Database("DB", "dev14-review");
  const journal = await emulator.getD1Database(
    "DELETION_JOURNAL",
    "dev14-review",
  );
  await journal.exec(
    "CREATE TABLE IF NOT EXISTS local_migrations(name TEXT PRIMARY KEY)",
  );
  for (const migration of migrations("journal")) {
    if (
      await journal
        .prepare("SELECT name FROM local_migrations WHERE name=?")
        .bind(migration.name)
        .first()
    )
      continue;
    await journal.batch([
      ...migrationStatements(migration.sql).map((sql) => journal.prepare(sql)),
      journal
        .prepare("INSERT INTO local_migrations(name) VALUES(?)")
        .bind(migration.name),
    ]);
  }
  await db.exec(
    "CREATE TABLE IF NOT EXISTS local_migrations(name TEXT PRIMARY KEY)",
  );
  for (const migration of migrations()) {
    if (
      await db
        .prepare("SELECT name FROM local_migrations WHERE name=?")
        .bind(migration.name)
        .first()
    )
      continue;
    await db.batch([
      ...migration.sql
        .split(";")
        .filter((part) => part.trim())
        .map((sql) => db.prepare(sql)),
      db
        .prepare("INSERT INTO local_migrations(name) VALUES(?)")
        .bind(migration.name),
    ]);
  }
  const account = randomUUID();
  const raw = token();
  const session = await digest(raw);
  const csrf = token();
  const now = Date.now();
  await db.batch([
    db
      .prepare("INSERT INTO pe_accounts(id,identity) VALUES(?,?)")
      .bind(account, account),
    db
      .prepare("INSERT INTO pe_sessions VALUES(?,?,?,?,?,?)")
      .bind(session, account, csrf, now + 900_000, now + 900_000, 0),
  ]);
  const owner = { account, session, now };
  const http = (route, body, target = account) =>
    emulator.dispatchFetch(origin + "/api/account/sync/" + route, {
      method: "POST",
      body: JSON.stringify({ version: 1, confirm: true, ...body }),
      headers: {
        Origin: origin,
        Cookie: "__Host-pe_session=" + raw,
        "Content-Type": "application/json",
        "X-Account-CSRF": csrf,
        "X-Account-Target": target,
      },
    });
  const denied = await http("pull", { cursor: 0 }, randomUUID());
  assert.equal(denied.status, 409);
  const usage = () => ({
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
  const initial = usage();
  const start = performance.now();
  for (let offset = 0; offset < 1000; offset += 12) {
    const events = Array.from(
      { length: Math.min(12, 1000 - offset) },
      (_, index) => {
        const id = randomUUID();
        return {
          event: randomUUID(),
          id,
          base: 0,
          record: {
            ...stamp({}, now + offset + index, "UTC"),
            kind: "note",
            id,
            title: "Synthetic DEV14",
            body: "Local D1 review",
            tags: ["synthetic"],
            created: now,
          },
        };
      },
    );
    const result = await push(metered(db, initial), owner, events, initial);
    assert.equal(
      result.every((receipt) => receipt.status === "applied"),
      true,
    );
    initial.requests++;
    initial.incomingBytes += new TextEncoder().encode(
      JSON.stringify({ confirm: true, version: 1, events }),
    ).length;
  }
  initial.wallMs = performance.now() - start;
  const paging = usage();
  const page = await pull(metered(db, paging), owner, 0);
  assert.equal(page.records.length, 32);
  const edit = {
    event: randomUUID(),
    id: page.records[0].id,
    base: 1,
    record: { ...page.records[0].record, body: "Synthetic edit", revision: 2 },
  };
  const apiStart = performance.now();
  const saved = await http("push", { events: [edit] });
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).receipts[0].status, "applied");
  const workerWallMs = performance.now() - apiStart;
  const duplicate = await http("push", { events: [edit] });
  assert.equal((await duplicate.json()).receipts[0].duplicate, true);
  const conflict = await http("push", {
    events: [
      {
        ...edit,
        event: randomUUID(),
        record: { ...edit.record, body: "Concurrent change" },
      },
    ],
  });
  assert.equal((await conflict.json()).receipts[0].status, "conflict");
  console.log(
    JSON.stringify({
      localWorker: "Miniflare/workerd",
      productionRehearsal,
      records: 1000,
      initial,
      paging,
      workerWallMs,
      accountIsolation: denied.status,
      checked: ["retry", "conflict"],
      hostKernel: process.platform,
    }),
  );
} finally {
  await emulator.dispose();
}
