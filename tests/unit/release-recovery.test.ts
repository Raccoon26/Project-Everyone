import { afterEach, describe, expect, it } from "vitest";
import { backup } from "node:sqlite";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localD1 } from "../../tools/local-d1.ts";
import { digest, token } from "../../infrastructure/account/http.ts";
import {
  d1Accounts,
  purgeClosedAccount,
} from "../../infrastructure/sync/account-repository.ts";
import {
  privacyOperators,
  privacyRequestApi,
} from "../../infrastructure/sync/privacy-requests.ts";
import {
  beginRestore,
  restoreGate,
} from "../../infrastructure/sync/deletion-journal.ts";
import {
  finishRestore,
  reconcileRestore,
} from "../../infrastructure/sync/restore.ts";
import { accountSecurity } from "../../infrastructure/sync/account-security.ts";
import worker from "../../infrastructure/sync/worker.ts";
import { projectCloudflareAccountId } from "../../tools/cloudflare-account.ts";

const origin = "https://release-review.example";
const now = 1_800_000_000_000;
const fixtures: ReturnType<typeof localD1>[] = [];
afterEach(() => fixtures.splice(0).forEach((fixture) => fixture.close()));
const database = (
  path = ":memory:",
  kind: "account" | "journal" = "account",
) => {
  const local = localD1(path, kind);
  fixtures.push(local);
  return local;
};

async function member(primary: ReturnType<typeof localD1>, subject: string) {
  const store = d1Accounts(primary.db);
  const identity = await digest(subject);
  const key = token();
  await store.signIn(
    identity,
    key,
    {
      csrf: token(),
      expires: now + 10_000_000,
      idleUntil: now + 10_000_000,
      freshUntil: now + 300_000,
    },
    now,
  );
  const session = (await store.active(key, now))!;
  return { identity, key, account: session.account, csrf: session.csrf };
}

async function setup() {
  const primary = database();
  const journal = database(":memory:", "journal");
  const actors = [
    { actor: "review-one", role: "reviewer", secret: token() },
    { actor: "review-two", role: "reviewer", secret: token() },
    { actor: "execute-one", role: "executor", secret: token() },
    { actor: "audit-one", role: "auditor", secret: token() },
  ];
  const operators = privacyOperators(
    JSON.stringify(
      await Promise.all(
        actors.map(async ({ secret, ...row }) => ({
          ...row,
          digest: await digest(secret),
        })),
      ),
    ),
  );
  let allow = true;
  let time = now;
  const api = privacyRequestApi(
    primary.db,
    journal.db,
    origin,
    operators,
    async () => allow,
    () => time,
  );
  const call = (path: string, body: object, actor?: number, site = origin) =>
    api(
      new Request(origin + "/api/account/privacy/" + path, {
        method: "POST",
        headers: {
          Origin: site,
          "Content-Type": "application/json",
          ...(actor === undefined
            ? {}
            : { Authorization: "Bearer " + actors[actor]!.secret }),
        },
        body: JSON.stringify(body),
      }),
    );
  const request = async (kind: "recover" | "delete") => {
    const secret = token();
    const result = await call("submit", { kind, secret });
    expect(result.status).toBe(202);
    return { secret, reference: (await result.json()).reference as string };
  };
  const approve = (
    reference: string,
    target: string,
    kind: "recover" | "delete",
    actor = 0,
  ) =>
    call(
      "operator/review",
      {
        reference,
        decision: "approve",
        target,
        evidence: "offline-evidence-reference",
        verification:
          kind === "delete" ? "verified-owner" : "verified-owner-google-access",
      },
      actor,
    );
  return {
    primary,
    journal,
    call,
    request,
    approve,
    rate: (value: boolean) => {
      allow = value;
    },
    advance: (ms: number) => {
      time += ms;
    },
  };
}

describe("release privacy requests", () => {
  it("accepts without account enumeration, stays idempotent, rejects PII and applies rate and origin checks", async () => {
    const f = await setup();
    const request = await f.request("delete");
    expect(
      (await f.call("submit", { kind: "delete", secret: request.secret }))
        .status,
    ).toBe(202);
    expect(
      f.journal.sqlite.prepare("SELECT count(*) n FROM pe_privacy_cases").get()
        ?.n,
    ).toBe(1);
    expect(
      (await f.call("submit", { kind: "recover", secret: request.secret }))
        .status,
    ).toBe(429);
    expect(
      (
        await f.call("submit", {
          kind: "delete",
          secret: token(),
          email: "test-invalid@example.invalid",
        })
      ).status,
    ).toBe(400);
    expect((await f.call("status", { secret: token() })).status).toBe(404);
    expect(
      (
        await f.call(
          "status",
          { secret: request.secret },
          undefined,
          "https://other.invalid",
        )
      ).status,
    ).toBe(403);
    const result = await (
      await f.call("status", { secret: request.secret })
    ).json();
    expect(result).toEqual({
      reference: request.reference,
      kind: "delete",
      status: "pending",
      appealAvailable: false,
    });
    expect(result).not.toHaveProperty("target");
    f.rate(false);
    expect(
      (await f.call("submit", { secret: token(), kind: "recover" })).status,
    ).toBe(429);
    expect((await f.call("status", { secret: request.secret })).status).toBe(
      429,
    );
  });
  it("requires independent roles, supports appeal, executes only a verified target and preserves the other account", async () => {
    const f = await setup();
    const a = await member(f.primary, "first"),
      b = await member(f.primary, "second");
    const request = await f.request("delete");
    expect(
      (await f.call("operator/execute", { reference: request.reference }, 2))
        .status,
    ).toBe(409);
    expect(
      (await f.approve(request.reference, a.account, "delete", 2)).status,
    ).toBe(403);
    expect(
      (
        await f.call(
          "operator/review",
          {
            reference: request.reference,
            decision: "reject",
            reason: "insufficient-evidence",
          },
          0,
        )
      ).status,
    ).toBe(200);
    expect(
      (await (await f.call("status", { secret: request.secret })).json())
        .reason,
    ).toBe("insufficient-evidence");
    expect((await f.call("appeal", { secret: request.secret })).status).toBe(
      200,
    );
    expect(
      (await f.approve(request.reference, a.account, "delete")).status,
    ).toBe(409);
    expect(
      (await f.approve(request.reference, a.account, "delete", 1)).status,
    ).toBe(200);
    expect(
      (await f.call("operator/execute", { reference: request.reference }, 1))
        .status,
    ).toBe(403);
    expect(
      (await f.call("operator/execute", { reference: request.reference }))
        .status,
    ).toBe(403);
    expect(
      (await f.call("operator/execute", { reference: request.reference }, 2))
        .status,
    ).toBe(200);
    expect(
      (await f.call("operator/execute", { reference: request.reference }, 2))
        .status,
    ).toBe(200);
    expect(await d1Accounts(f.primary.db).active(a.key, now)).toBeUndefined();
    expect((await d1Accounts(f.primary.db).active(b.key, now))?.account).toBe(
      b.account,
    );
    expect(
      f.journal.sqlite.prepare("SELECT account FROM pe_deletion_journal").get()
        ?.account,
    ).toBe(a.account);
    expect(
      (await f.call("operator/audit", { reference: request.reference }, 0))
        .status,
    ).toBe(403);
    const audit = await (
      await f.call("operator/audit", { reference: request.reference }, 3)
    ).json();
    expect(
      audit.events.map((event: { action: string }) => event.action),
    ).toEqual([
      "pending",
      "rejected",
      "pending",
      "approved",
      "executing",
      "completed",
    ]);
    expect(JSON.stringify(audit)).not.toContain(request.secret);
    expect(
      (await (await f.call("status", { secret: request.secret })).json())
        .status,
    ).toBe("completed");
  });
  it("recovery cannot transfer identity, is time-limited and revokes existing sessions", async () => {
    const f = await setup();
    const a = await member(f.primary, "owner"),
      b = await member(f.primary, "other");
    const request = await f.request("recover");
    expect(
      (
        await f.call(
          "operator/review",
          {
            reference: request.reference,
            decision: "approve",
            target: a.account,
            evidence: "offline-evidence-reference",
            verification: "verified-owner",
          },
          0,
        )
      ).status,
    ).toBe(400);
    expect(
      (await f.approve(request.reference, a.account, "recover")).status,
    ).toBe(200);
    const code = token();
    const executed = await f.call(
      "operator/execute",
      { reference: request.reference, recoveryCode: code },
      2,
    );
    expect(await executed.json()).toEqual({
      status: "completed",
      grantAvailable: true,
    });
    expect(await d1Accounts(f.primary.db).active(a.key, now)).toBeUndefined();
    expect(await d1Accounts(f.primary.db).identity(a.identity, false)).toBe(
      a.account,
    );
    const newSession = await member(f.primary, "owner");
    const service = accountSecurity(f.primary.db, origin, () => now);
    expect(
      (
        await service.handle(
          "register/start",
          { recovery: code },
          { account: b.account, session: b.key, now },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await service.handle(
          "register/start",
          {},
          { account: a.account, session: newSession.key, now },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await service.handle(
          "register/start",
          { recovery: code },
          { account: a.account, session: newSession.key, now: now + 600_001 },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await service.handle(
          "register/start",
          { recovery: code },
          { account: a.account, session: newSession.key, now },
        )
      ).status,
    ).toBe(200);
  });
});

describe("separate deletion journal and restore", () => {
  it("reconciles a restored pre-deletion snapshot, drops stale sessions, preserves B data and allows distinct re-registration", async () => {
    const primary = database(),
      journal = database(":memory:", "journal");
    const a = await member(primary, "owner-a"),
      b = await member(primary, "owner-b");
    for (const item of [a, b])
      primary.sqlite
        .prepare(
          "INSERT INTO pe_records(account,id,kind,version,cursor,hash,body,bytes) VALUES(?,?,'note',1,1,'fixture','{}',2)",
        )
        .run(item.account, "note-" + item.account);
    const root = await mkdtemp(join(tmpdir(), "pe-dev31-restore-"));
    try {
      const before = join(root, "before.sqlite");
      await backup(primary.sqlite, before);
      expect(
        await d1Accounts(primary.db, journal.db).closeAccount(
          a.account,
          a.key,
          true,
          now,
        ),
      ).toBe(true);
      await purgeClosedAccount(primary.db, now, a.account, journal.db);
      expect((await restoreGate(primary.db, journal.db)).ready).toBe(true);
      const epoch = await beginRestore(journal.db);
      expect((await restoreGate(primary.db, journal.db)).ready).toBe(false);
      const restored = localD1(before);
      try {
        expect(await d1Accounts(restored.db).active(a.key, now)).toBeDefined();
        expect((await restoreGate(restored.db, journal.db)).ready).toBe(false);
        await expect(
          finishRestore(restored.db, journal.db, epoch),
        ).rejects.toThrow("reconciliation");
        expect(
          await reconcileRestore(restored.db, journal.db, epoch, now),
        ).toEqual({ examined: 1, removed: 1, epoch });
        expect((await restoreGate(restored.db, journal.db)).ready).toBe(false);
        expect(
          await d1Accounts(restored.db).active(a.key, now),
        ).toBeUndefined();
        expect(
          await d1Accounts(restored.db).active(b.key, now),
        ).toBeUndefined();
        expect(
          restored.sqlite.prepare("SELECT account FROM pe_records").all(),
        ).toEqual([{ account: b.account }]);
        await finishRestore(restored.db, journal.db, epoch);
        expect((await restoreGate(restored.db, journal.db)).ready).toBe(true);
        const next = await member(restored, "owner-a");
        expect(next.account).not.toBe(a.account);
        expect(next.account).not.toBe(b.account);
        expect(await d1Accounts(restored.db).identity(b.identity, false)).toBe(
          b.account,
        );
      } finally {
        restored.close();
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("keeps an unacknowledged tombstone when journal writes fail and retries before physical deletion", async () => {
    const primary = database(),
      uninitialized = database(),
      journal = database(":memory:", "journal");
    const a = await member(primary, "owner");
    await expect(
      d1Accounts(primary.db, uninitialized.db).closeAccount(
        a.account,
        a.key,
        true,
        now,
      ),
    ).rejects.toThrow();
    expect(await d1Accounts(primary.db).active(a.key, now)).toBeUndefined();
    await expect(
      purgeClosedAccount(primary.db, now, a.account, uninitialized.db),
    ).rejects.toThrow();
    expect(
      primary.sqlite
        .prepare("SELECT deleted_at FROM pe_accounts WHERE id=?")
        .get(a.account)?.deleted_at,
    ).toBe(now);
    await purgeClosedAccount(primary.db, now, a.account, journal.db);
    expect(
      primary.sqlite
        .prepare("SELECT id FROM pe_accounts WHERE id=?")
        .get(a.account),
    ).toBeUndefined();
    expect(
      journal.sqlite.prepare("SELECT account FROM pe_deletion_journal").get()
        ?.account,
    ).toBe(a.account);
  });

  it("does not enable live account APIs with a missing journal or during maintenance", async () => {
    const primary = database(),
      journal = database(":memory:", "journal");
    const env = {
      DB: primary.db,
      PUBLIC_ORIGIN: origin,
      SYNC_ENABLED: "1",
      GOOGLE_CLIENT_ID: "fixture.apps.googleusercontent.com",
      GOOGLE_CLIENT_SECRET: "fixture-only",
      CLOUDFLARE_ACCOUNT_ID: projectCloudflareAccountId,
    };
    const request = () => new Request(origin + "/api/account/session");
    expect((await worker.fetch(request(), env)).status).toBe(404);
    expect(
      (await worker.fetch(request(), { ...env, DELETION_JOURNAL: journal.db }))
        .status,
    ).toBe(200);
    await beginRestore(journal.db);
    expect(
      (await worker.fetch(request(), { ...env, DELETION_JOURNAL: journal.db }))
        .status,
    ).toBe(503);
  });
});
