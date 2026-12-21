import { afterEach, describe, expect, it } from "vitest";
import { createAccountService } from "../../infrastructure/account/service.ts";
import { digest, token } from "../../infrastructure/account/http.ts";
import { transferLimit } from "../../infrastructure/account/contracts.ts";
import {
  d1Accounts,
  purgeClosedAccount,
} from "../../infrastructure/sync/account-repository.ts";
import { syncApi } from "../../infrastructure/sync/api.ts";
import {
  messageLimit,
  syncPath,
  type ChangePage,
  type Mutation,
  type Receipt,
} from "../../infrastructure/sync/contracts.ts";
import { pull, push } from "../../infrastructure/sync/repository.ts";
import worker from "../../infrastructure/sync/worker.ts";
import {
  encodeBackup,
  inspectBackup,
} from "../../packages/progress-engine/src/backup.ts";
import {
  stamp,
  type RecordOf,
} from "../../packages/progress-engine/src/model.ts";
import { localD1 } from "../../tools/local-d1.ts";

const origin = "http://127.0.0.1:4328";
const now = 1_800_000_000_000;
const stores: ReturnType<typeof localD1>[] = [];
function setup() {
  const local = localD1();
  stores.push(local);
  const accounts = d1Accounts(local.db);
  const api = syncApi(local.db);
  const fetch = createAccountService(
    origin,
    {
      authorization: () => new URL(origin),
      exchange: async () => {
        throw new Error("review sign-in is provided separately");
      },
    },
    { loopbackReview: true, store: accounts, sync: api, now: () => now },
  );
  return { ...local, accounts, fetch };
}
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
});

async function member(
  context: ReturnType<typeof setup>,
  identity: string,
  fresh = false,
) {
  const account = (await context.accounts.identity(identity, true))!;
  const raw = token();
  const session = await digest(raw);
  const csrf = token();
  expect(
    await context.accounts.startSession(
      session,
      {
        account,
        csrf,
        expires: now + 240_000,
        idleUntil: now + 180_000,
        freshUntil: fresh ? now + 60_000 : 0,
      },
      undefined,
      now,
    ),
  ).toBe(true);
  return { account, session, csrf, cookie: "pe_session=" + raw, now };
}
type Member = Awaited<ReturnType<typeof member>>;

function request(
  context: ReturnType<typeof setup>,
  owner: Member,
  route: string,
  body: object,
  extra: HeadersInit = {},
) {
  const headers = new Headers({
    "Content-Type": "application/json",
    Origin: origin,
    Cookie: owner.cookie,
    "X-Account-CSRF": owner.csrf,
    "X-Account-Target": owner.account,
  });
  new Headers(extra).forEach((value, key) => headers.set(key, value));
  const path =
    route === "delete" || route === "revoke" ? "/api/account/" : syncPath;
  return context.fetch(
    new Request(origin + path + route, {
      method: "POST",
      headers,
      body: JSON.stringify({ version: 1, confirm: true, ...body }),
    }),
  );
}

const note = (
  id: string = crypto.randomUUID(),
  body = "Synthetic note",
  rev = 1,
): RecordOf<"note"> => ({
  ...stamp(
    {
      country: "NZ",
      subdivision: "NZ-AUK",
      ui: "ko",
      explanation: "ja",
      target: "en",
      support: "ar",
      curriculum: { id: "curriculum:synthetic-nz", revision: 2 },
      level: 9,
    },
    now,
    "UTC",
    rev,
  ),
  kind: "note",
  id,
  body,
  title: "Review note",
  tags: [],
  created: now,
});
const change = (
  record: Mutation["record"],
  base = 0,
  id = record?.id ?? crypto.randomUUID(),
): Mutation => ({ id, base, event: crypto.randomUUID(), record });
async function upload(
  context: ReturnType<typeof setup>,
  owner: Member,
  ...events: Mutation[]
) {
  const result = await request(context, owner, "push", { events });
  if (!result.ok) throw new Error(result.status + " " + (await result.text()));
  return ((await result.json()) as { receipts: Receipt[] }).receipts;
}

describe("DEV-14 local D1 sync contract", () => {
  it("keeps an interrupted upload retryable across operational read-only and rate limits", async () => {
    const context = setup();
    const owner = await member(context, "readiness-synthetic");
    const first = note();
    await upload(context, owner, change(first));
    const pending = change(note(first.id, "Pending local edit", 2), 1);
    const requestFor = () =>
      new Request(origin + syncPath + "push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version: 1, confirm: true, events: [pending] }),
      });
    const readOnly = syncApi(context.db, undefined, { readOnly: true });
    const stopped = await readOnly(requestFor(), owner);
    expect(stopped.status).toBe(503);
    expect(stopped.headers.get("Retry-After")).toBe("120");
    const rate = syncApi(context.db, undefined, { rate: async () => false });
    const limited = await rate(requestFor(), owner);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("60");
    const current = await pull(context.db, owner, 0);
    expect(current.records[0]?.record).toMatchObject({
      body: first.body,
      revision: 1,
    });
    const recovered = await upload(context, owner, pending);
    expect(recovered[0]?.status).toBe("applied");
    expect((await upload(context, owner, pending))[0]?.duplicate).toBe(true);
    expect((await pull(context.db, owner, 0)).records[0]?.record).toMatchObject(
      { body: "Pending local edit", revision: 2 },
    );
  });
  it("applies all migrations and uses the account/cursor index for keyset pages", () => {
    const local = setup();
    expect(
      local.sqlite.prepare("SELECT count(*) AS n FROM local_migrations").get()
        ?.n,
    ).toBe(5);
    expect(
      local.sqlite
        .prepare("SELECT name FROM local_migrations WHERE name=?")
        .get("0005_release_recovery.sql"),
    ).toEqual({ name: "0005_release_recovery.sql" });
    const plan = local.sqlite
      .prepare(
        `EXPLAIN QUERY PLAN SELECT id,body FROM pe_records
      WHERE account=? AND cursor>? ORDER BY cursor LIMIT 33`,
      )
      .all("account", 5);
    expect(plan.map((row) => row.detail).join(" ")).toContain(
      "SEARCH pe_records USING INDEX pe_records_delta",
    );
    expect(plan.map((row) => row.detail).join(" ")).not.toContain(
      "SCAN pe_records",
    );
  });

  it("keeps the DEV-13 transfer limit and atomically rolls back database failures", async () => {
    const local = setup();
    const a = await member(local, "transfer-boundary");
    const tooLarge = await local.fetch(
      new Request(origin + "/api/account/transfer", {
        method: "POST",
        body: "{}",
        headers: {
          Origin: origin,
          Cookie: a.cookie,
          "X-Account-CSRF": a.csrf,
          "X-Account-Target": a.account,
          "Content-Type": "application/x-ndjson",
          "Content-Length": String(transferLimit + 1),
        },
      }),
    );
    expect(tooLarge.status).toBe(413);
    await expect(
      local.db.batch([
        local.db
          .prepare("UPDATE pe_accounts SET cursor=cursor+1 WHERE id=?")
          .bind(a.account),
        local.db
          .prepare("INSERT INTO pe_accounts(id,identity) VALUES(?,?)")
          .bind(a.account, "duplicate"),
      ]),
    ).rejects.toThrow();
    expect((await pull(local.db, a, 0)).snapshot).toBe(0);
  });

  it("requires an active account, matched destination, origin, version, consent and CSRF", async () => {
    const local = setup();
    const a = await member(local, "a");
    const b = await member(local, "b");
    for (const [headers, code] of [
      [{ Origin: "https://other.example" }, 403],
      [{ "X-Account-CSRF": token() }, 403],
      [{ "X-Account-Target": b.account }, 409],
      [{ Cookie: "" }, 401],
    ] as const)
      expect(
        (await request(local, a, "pull", { cursor: 0 }, headers)).status,
      ).toBe(code);
    expect(
      (await request(local, a, "pull", { cursor: 0, version: 0 })).status,
    ).toBe(426);
    expect(
      (await request(local, a, "pull", { cursor: 0, confirm: false })).status,
    ).toBe(400);
    expect(
      (
        await request(
          local,
          a,
          "pull",
          { cursor: 0 },
          { "Content-Length": String(messageLimit + 1) },
        )
      ).status,
    ).toBe(413);
    expect(
      (
        await worker.fetch(new Request(origin + syncPath + "pull"), {
          DB: local.db,
        })
      ).status,
    ).toBe(404);
    const own = change(note());
    expect((await upload(local, a, own))[0]?.status).toBe("applied");
    const other = await pull(local.db, b, 0);
    expect(other.records).toEqual([]);
    expect(Boolean(await local.accounts.active(b.session, now + 180_001))).toBe(
      false,
    );
    expect(Boolean(await local.accounts.active(a.session, now + 240_001))).toBe(
      false,
    );
  });

  it("keeps SQL-shaped text account-local and rejects malformed or oversized request bodies", async () => {
    const local = setup();
    const a = await member(local, "synthetic-' OR 1=1 --");
    const b = await member(local, "synthetic-ordinary");
    const payload =
      "'); DELETE FROM pe_accounts; -- <img src=x onerror=alert(1)>";
    const record = note(undefined, payload);
    expect((await upload(local, a, change(record)))[0]?.status).toBe("applied");
    const own = await pull(local.db, a, 0);
    expect(own.records[0]?.record).toEqual(record);
    expect((await pull(local.db, b, 0)).records).toEqual([]);
    const headers = {
      Origin: origin,
      Cookie: a.cookie,
      "X-Account-CSRF": a.csrf,
      "X-Account-Target": a.account,
      "Content-Type": "application/json",
    };
    for (const [body, status] of [
      ["{", 400],
      ["x".repeat(messageLimit + 1), 413],
    ] as const) {
      const result = await local.fetch(
        new Request(origin + syncPath + "push", {
          method: "POST",
          headers,
          body,
        }),
      );
      expect(result.status).toBe(status);
    }
    expect((await pull(local.db, a, 0)).records).toEqual(own.records);
    expect(
      local.sqlite.prepare("PRAGMA integrity_check").get()?.integrity_check,
    ).toBe("ok");
  });

  it("groups writes atomically, deduplicates retry and rejects event reuse", async () => {
    const local = setup();
    const a = await member(local, "a");
    const left = change(note());
    const right = change(note());
    const first = await upload(local, a, left, right);
    expect(
      first.map((receipt) => [
        receipt.version,
        receipt.status,
        receipt.duplicate,
      ]),
    ).toEqual([
      [1, "applied", false],
      [1, "applied", false],
    ]);
    expect((await upload(local, a, left))[0]).toMatchObject({
      duplicate: true,
      version: 1,
      status: "applied",
    });
    expect(
      (
        await upload(local, a, {
          ...left,
          record: note(left.id, "Other input"),
        })
      )[0]?.status,
    ).toBe("event-reused");
    const good = change(note());
    expect(
      (
        await request(local, a, "push", {
          events: [good, { ...right, event: "bad" }],
        })
      ).status,
    ).toBe(400);
    expect((await pull(local.db, a, 0)).records.map((row) => row.id)).toEqual([
      left.id,
      right.id,
    ]);
  });

  it("uses the precondition across devices and preserves tombstones, history and quota failures", async () => {
    const local = setup();
    const a = await member(local, "same");
    const b = await member(local, "same");
    const initial = change(note());
    await upload(local, a, initial);
    const saved = await upload(
      local,
      a,
      change(note(initial.id, "First edit", 2), 1),
    );
    expect(saved[0]?.version).toBe(2);
    const conflict = await upload(
      local,
      b,
      change(note(initial.id, "Second edit", 2), 1),
    );
    expect(conflict[0]?.status).toBe("conflict");
    expect(
      (await upload(local, b, change(null, 1, initial.id)))[0]?.status,
    ).toBe("conflict");
    const overwritten = await upload(
      local,
      b,
      change(note(initial.id, "Explicit decision", 3), 2),
    );
    expect(overwritten[0]?.version).toBe(3);
    await upload(local, a, change(null, 3, initial.id));
    expect((await pull(local.db, b, 1)).records[0]).toMatchObject({
      record: null,
      version: 4,
    });
    expect(
      (await upload(local, b, change(note(initial.id, "Stale"), 1)))[0]?.status,
    ).toBe("conflict");
    expect(
      (await push(local.db, a, [change(note())], undefined, 1))[0]?.status,
    ).toBe("capacity");
  });

  it("pages and resumes, requires a stable account export and preserves exact content attributes", async () => {
    const local = setup();
    const a = await member(local, "a");
    const expected = Array.from({ length: 4 }, () => note());
    await upload(local, a, ...expected.map((value) => change(value)));
    const first = (await (
      await request(local, a, "export", { cursor: 0, limit: 2 })
    ).json()) as ChangePage;
    const second = (await (
      await request(local, a, "export", {
        cursor: first.cursor,
        limit: 2,
        snapshot: first.snapshot,
      })
    ).json()) as ChangePage;
    const output = [...first.records, ...second.records].map(
      (row) => row.record!,
    );
    const verified = await inspectBackup(
      new Blob([await encodeBackup(output)]),
    );
    expect(verified.records).toEqual(expected);
    await upload(local, a, change(note()));
    expect(
      (
        await request(local, a, "export", {
          cursor: first.cursor,
          snapshot: first.snapshot,
        })
      ).status,
    ).toBe(409);
  });

  it("isolates the prior transfer, revokes every device, and purges deleted account data", async () => {
    const local = setup();
    const a = await member(local, "same", true);
    const b = await member(local, "same");
    const other = await member(local, "other");
    const row = note();
    const backup = await encodeBackup([row]);
    const receipt = {
      id: crypto.randomUUID(),
      records: 1,
      bytes: new TextEncoder().encode(backup).length,
      sha256: "review-digest",
    };
    expect(
      (
        await local.accounts.saveTransfer(
          a.account,
          a.session,
          backup,
          receipt,
          now,
        )
      )?.created,
    ).toBe(true);
    expect(
      (
        await local.accounts.saveTransfer(
          a.account,
          a.session,
          backup,
          { ...receipt, id: crypto.randomUUID() },
          now,
        )
      )?.created,
    ).toBe(false);
    expect(
      await local.accounts.transfer(other.account, receipt.id),
    ).toBeUndefined();
    expect((await pull(local.db, b, 0)).records).toEqual([]);
    await upload(local, b, change(row));
    expect(
      (
        await request(local, b, "delete", {
          confirm: "delete",
          account: b.account,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(local, a, "delete", {
          confirm: "delete",
          account: a.account,
        })
      ).status,
    ).toBe(200);
    expect(Boolean(await local.accounts.active(b.session, now))).toBe(false);
    expect((await request(local, b, "pull", { cursor: 0 })).status).toBe(401);
    expect(await purgeClosedAccount(local.db, now)).toBe(true);
    expect(
      local.sqlite.prepare("SELECT count(*) AS n FROM pe_records").get()?.n,
    ).toBe(0);
    expect(
      local.sqlite.prepare("SELECT count(*) AS n FROM pe_transfers").get()?.n,
    ).toBe(0);
    expect(Boolean(await local.accounts.active(other.session, now))).toBe(true);
  });

  it("retains all disciplines, levels, curricula and independent language roles across page boundaries", async () => {
    const local = setup();
    const a = await member(local, "regional");
    const countries = [
      { country: "KR", subdivision: "KR-11" },
      { country: "JP", subdivision: "JP-13" },
      { country: "NZ", subdivision: "NZ-AUK" },
    ];
    const records = Array.from({ length: 23 }, (_, index) => {
      const region = countries[index % countries.length]!;
      return {
        ...note(),
        context: {
          ...region,
          ui: "ko",
          explanation: "en",
          target: "ja",
          support: "ar",
          discipline:
            "discipline:" +
            (index === 22
              ? "synthetic-23"
              : String(index + 1).padStart(2, "0")),
          curriculum: {
            id: "curriculum:synthetic-" + region.country.toLowerCase(),
            revision: 3,
          },
          unit: { id: "unit:sync-review", revision: 7 },
          level: index % 10,
        },
      };
    });
    await upload(
      local,
      a,
      ...records.slice(0, 12).map((record) => change(record)),
    );
    await upload(
      local,
      a,
      ...records.slice(12).map((record) => change(record)),
    );
    const first = await pull(local.db, a, 0, undefined, 12);
    const tail = await pull(local.db, a, first.cursor, undefined, 12);
    expect(first.more).toBe(true);
    expect(tail.more).toBe(false);
    expect(
      [...first.records, ...tail.records].map(({ record }) => record),
    ).toEqual(records);
  });
});
