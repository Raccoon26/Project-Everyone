import { afterEach, describe, expect, it } from "vitest";
import { reviewAuthenticator } from "../fixtures/passkey-authenticator.ts";
import { createAccountService } from "../../infrastructure/account/service.ts";
import { digest, token } from "../../infrastructure/account/http.ts";
import {
  d1Accounts,
  purgeClosedAccount,
} from "../../infrastructure/sync/account-repository.ts";
import { accountSecurity } from "../../infrastructure/sync/account-security.ts";
import { localD1 } from "../../tools/local-d1.ts";
import type { AccountStatus } from "../../infrastructure/account/contracts.ts";

const origin = "https://security-review.example";
const rpID = new URL(origin).hostname;
const initial = 1_800_000_000_000;
const locals: ReturnType<typeof localD1>[] = [];
afterEach(() => locals.splice(0).forEach((local) => local.close()));
const authenticator = () => reviewAuthenticator(origin);

function fixture() {
  const local = localD1();
  locals.push(local);
  let now = initial;
  const store = d1Accounts(local.db);
  const service = createAccountService(
    origin,
    {
      authorization: (params) =>
        new URL("https://accounts.google.com/?" + params),
      exchange: async ({ code }) => ({
        issuer: "https://accounts.google.com",
        subject: code,
      }),
    },
    {
      store,
      now: () => now,
      security: accountSecurity(local.db, origin, () => now),
    },
  );
  const call = (route: string, init: RequestInit = {}) =>
    service(new Request(origin + "/api/account/" + route, init));
  type Member = Extract<AccountStatus, { account: string }>;
  async function signIn(subject: string, enroll = false) {
    const start = await call("start", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: true, returnTo: "/en/login/", enroll }),
    });
    expect(start.status).toBe(200);
    const cookies = start.headers.getSetCookie().map((c) => c.split(";")[0]!);
    const state = new URL((await start.json()).location).searchParams.get(
      "state",
    );
    const callback = await call(
      "callback?code=" + subject + "&state=" + state,
      { headers: { cookie: cookies.join("; ") } },
    );
    expect(callback.headers.get("location")).toBe("/en/login/");
    const session = callback.headers
      .getSetCookie()
      .find((c) => c.startsWith("__Host-pe_session="))!
      .split(";")[0]!;
    const setup = cookies.find((c) => c.startsWith("__Host-pe_setup=")) ?? "";
    const cookie = [session, setup].filter(Boolean).join("; ");
    const status = await call("session", { headers: { cookie } });
    const member = (await status.json()) as Member;
    expect(member.account).toBeTruthy();
    return { cookie, session, member };
  }
  type MemberSession = Awaited<ReturnType<typeof signIn>>;
  const post = (
    who: MemberSession,
    route: string,
    body: object,
    cookie = who.cookie,
    originHeader = origin,
    csrf = who.member.csrf,
  ) =>
    call(route, {
      method: "POST",
      headers: {
        Origin: originHeader,
        Cookie: cookie,
        "Content-Type": "application/json",
        "X-Account-CSRF": csrf,
        "X-Account-Target": who.member.account,
      },
      body: JSON.stringify({ account: who.member.account, ...body }),
    });
  async function register(
    who: MemberSession,
    key: Awaited<ReturnType<typeof authenticator>>,
    grant: object = {},
  ) {
    const start = await post(who, "security/register/start", grant);
    expect(start.status).toBe(200);
    const { challenge } = await start.json();
    const finish = await post(who, "security/register/finish", {
      credential: await key.register(challenge),
    });
    expect(finish.status).toBe(200);
    return (await finish.json()).recovery as string;
  }
  async function prove(
    who: MemberSession,
    key: Awaited<ReturnType<typeof authenticator>>,
    purpose: string,
    counter: number,
  ) {
    const start = await post(who, "security/verify/start", { purpose });
    expect(start.status).toBe(200);
    const { challenge } = await start.json();
    const finish = await post(who, "security/verify/finish", {
      purpose,
      credential: await key.verify(challenge, counter),
    });
    expect(finish.status).toBe(200);
    return (await finish.json()).proof as string;
  }
  const row = (sql: string) => local.sqlite.prepare(sql).get();
  return {
    ...local,
    call,
    signIn,
    post,
    register,
    prove,
    row,
    advance: (ms: number) => {
      now += ms;
    },
    now: () => now,
  };
}

describe("DEV-29 server-bound passkey and deletion", () => {
  it("initial registration needs a new-account setup cookie, never an ordinary or stolen session", async () => {
    const f = fixture(),
      who = await f.signIn("one", true);
    expect(who.member.security?.canSetup).toBe(true);
    const other = await f.signIn("one", true);
    expect(other.member.security?.canSetup).toBe(false);
    expect((await f.post(other, "security/register/start", {})).status).toBe(
      403,
    );
    expect(
      (await f.post(who, "security/register/start", {}, who.session)).status,
    ).toBe(403);
    expect(
      (
        await f.post(
          who,
          "security/register/start",
          {},
          who.cookie,
          "https://different.example",
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await f.post(
          who,
          "security/register/start",
          {},
          who.cookie,
          origin,
          token(),
        )
      ).status,
    ).toBe(403);
    const key = await authenticator();
    const recovery = await f.register(who, key);
    expect(recovery).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(f.row("SELECT count(*) n FROM pe_setup_grants")?.n).toBe(0);
    expect(f.row("SELECT count(*) n FROM pe_passkeys")?.n).toBe(1);
    expect(f.row("SELECT code_hash FROM pe_recovery")?.code_hash).toBe(
      await digest(recovery),
    );
    expect((await f.post(who, "security/register/start", {})).status).toBe(403);
  });
  it.each([
    "unauthorized",
    "wrong-origin",
    "wrong-rp",
    "wrong-signature",
    "cross-origin",
    "other-session",
    "replay",
    "expired",
  ] as const)("rejects %s assertions", async (kind) => {
    const f = fixture(),
      who = await f.signIn("one", true),
      key = await authenticator();
    await f.register(who, key);
    const start = await f.post(who, "security/verify/start", {
      purpose: "delete",
    });
    const { challenge } = await start.json();
    const other = kind === "other-session" ? await f.signIn("one") : who;
    const credential = await key.verify(challenge, 1, {
      uv: kind !== "unauthorized",
      site: kind === "wrong-origin" ? "https://different.example" : origin,
      host: kind === "wrong-rp" ? "different.example" : rpID,
      crossOrigin: kind === "cross-origin",
      badSignature: kind === "wrong-signature",
    });
    if (kind === "replay")
      expect(
        (
          await f.post(who, "security/verify/finish", {
            purpose: "delete",
            credential,
          })
        ).status,
      ).toBe(200);
    if (kind === "expired") f.advance(300001);
    expect(
      (
        await f.post(other, "security/verify/finish", {
          purpose: "delete",
          credential,
        })
      ).status,
    ).not.toBe(200);
  });
  it("rejects non-none attestation and reissued registration challenges", async () => {
    const f = fixture(),
      who = await f.signIn("one", true),
      key = await authenticator();
    const first = await (
      await f.post(who, "security/register/start", {})
    ).json();
    const second = await (
      await f.post(who, "security/register/start", {})
    ).json();
    expect(
      (
        await f.post(who, "security/register/finish", {
          credential: await key.register(first.challenge),
        })
      ).status,
    ).not.toBe(200);
    expect(
      (
        await f.post(who, "security/register/finish", {
          credential: await key.register(second.challenge, {
            format: "packed",
          }),
        })
      ).status,
    ).not.toBe(200);
    expect(f.row("SELECT count(*) n FROM pe_passkeys")?.n).toBe(0);
  });
  it("binds proof purpose and session, revokes all sessions, then permanently closes and purges data", async () => {
    const f = fixture(),
      one = await f.signIn("one", true),
      key = await authenticator();
    await f.register(one, key);
    const second = await f.signIn("one"),
      outsider = await f.signIn("two");
    const proof = await f.prove(one, key, "revoke", 1);
    expect(
      (await f.post(one, "delete", { confirm: "delete", proof })).status,
    ).not.toBe(200);
    expect(
      (await f.post(second, "revoke", { confirm: "revoke", proof })).status,
    ).not.toBe(200);
    expect(
      (await f.post(outsider, "revoke", { confirm: "revoke", proof })).status,
    ).not.toBe(200);
    expect(
      (await f.post(one, "revoke", { confirm: "revoke", proof })).status,
    ).toBe(200);
    await expect(
      (await f.call("session", { headers: { cookie: second.cookie } })).json(),
    ).resolves.toMatchObject({ account: null });
    const back = await f.signIn("one");
    expect(back.member.account).toBe(one.member.account);
    expect(
      (await f.post(back, "delete", { confirm: "delete", proof })).status,
    ).not.toBe(200);
    f.sqlite
      .prepare(
        "INSERT INTO pe_records(account,id,kind,version,cursor,hash,body,bytes) VALUES(?,?,?,?,?,?,?,?)",
      )
      .run(
        one.member.account,
        "synthetic-plan",
        "study-plan",
        1,
        1,
        "hash",
        "{}",
        2,
      );
    f.sqlite
      .prepare(
        "INSERT INTO pe_transfers(account,id,sha256,records,bytes) VALUES(?,?,?,?,?)",
      )
      .run(one.member.account, "synthetic-backup", "hash", 1, 2);
    f.sqlite
      .prepare(
        "INSERT INTO pe_transfer_parts(account,transfer,part,body) VALUES(?,?,?,?)",
      )
      .run(one.member.account, "synthetic-backup", 0, "{}");
    const del = await f.prove(back, key, "delete", 2);
    const deletions = await Promise.all([
      f.post(back, "delete", { confirm: "delete", proof: del }),
      f.post(back, "delete", { confirm: "delete", proof: del }),
    ]);
    expect(deletions.filter((result) => result.status === 200)).toHaveLength(1);
    expect(
      (await f.post(back, "delete", { confirm: "delete", proof: del })).status,
    ).not.toBe(200);
    for (const table of [
      "pe_passkeys",
      "pe_recovery",
      "pe_records",
      "pe_transfers",
      "pe_transfer_parts",
      "pe_security_proofs",
      "pe_security_challenges",
    ])
      expect(f.row("SELECT count(*) n FROM " + table)?.n).toBe(0);
    expect(f.row("SELECT count(*) n FROM pe_accounts")?.n).toBe(1);
    await expect(
      (
        await f.call("session", { headers: { cookie: outsider.cookie } })
      ).json(),
    ).resolves.toMatchObject({ account: outsider.member.account });
    const replacement = await f.signIn("one", true);
    expect(replacement.member.account).not.toBe(one.member.account);
    expect(replacement.member.security?.canSetup).toBe(true);
  });
  it("rejects oversized and malformed security input without changing account ownership", async () => {
    const f = fixture(),
      who = await f.signIn("one", true);
    expect(
      (
        await f.post(who, "security/register/start", {
          extra: "a".repeat(65537),
        })
      ).status,
    ).toBe(413);
    expect(
      (await f.post(who, "security/register/start", { account: "' OR 1=1 --" }))
        .status,
    ).toBe(409);
    expect(
      (await f.post(who, "security/verify/../../delete", { confirm: "delete" }))
        .status,
    ).not.toBe(200);
    expect(
      (
        await f.post(who, "security/verify/start", {
          purpose: "<script>alert(1)</script>",
        })
      ).status,
    ).toBe(400);
    expect(f.row("SELECT count(*) n FROM pe_accounts")?.n).toBe(1);
    expect(f.row("SELECT count(*) n FROM pe_security_challenges")?.n).toBe(0);
  });
  it("stops further backup chunks when the session is revoked during a transfer", async () => {
    const f = fixture(),
      who = await f.signIn("one", true),
      key = await authenticator();
    await f.register(who, key);
    f.sqlite
      .prepare(
        "INSERT INTO pe_transfers(account,id,sha256,records,bytes) VALUES(?,?,?,?,?)",
      )
      .run(who.member.account, "synthetic-transfer", "hash", 1, 6);
    const insert = f.sqlite.prepare(
      "INSERT INTO pe_transfer_parts(account,transfer,part,body) VALUES(?,?,?,?)",
    );
    insert.run(who.member.account, "synthetic-transfer", 0, "one");
    insert.run(who.member.account, "synthetic-transfer", 1, "two");
    const result = await f.call("transfer?id=synthetic-transfer", {
      headers: { cookie: who.cookie },
    });
    expect(result.status).toBe(200);
    const reader = result.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("one");
    const proof = await f.prove(who, key, "revoke", 1);
    expect(
      (await f.post(who, "revoke", { confirm: "revoke", proof })).status,
    ).toBe(200);
    await expect(reader.read()).rejects.toThrow("Transfer authorization ended");
    expect(
      (
        await f.call("transfer?id=synthetic-transfer", {
          headers: { cookie: who.cookie },
        })
      ).status,
    ).toBe(401);
  });
  it("keeps closed account inaccessible during failed physical purge and safely resumes", async () => {
    const f = fixture(),
      who = await f.signIn("one", true),
      key = await authenticator();
    await f.register(who, key);
    f.sqlite
      .prepare(
        "INSERT INTO pe_records(account,id,kind,version,cursor,hash,body,bytes) VALUES(?,?,?,?,?,?,?,?)",
      )
      .run(
        who.member.account,
        "synthetic-record",
        "note",
        1,
        1,
        "hash",
        "{}",
        2,
      );
    const proof = await f.prove(who, key, "delete", 1);
    f.sqlite.exec(
      "CREATE TRIGGER fail_purge BEFORE DELETE ON pe_records BEGIN SELECT RAISE(ABORT,'synthetic'); END",
    );
    expect(
      (await f.post(who, "delete", { confirm: "delete", proof })).status,
    ).toBe(200);
    expect(
      f.row("SELECT count(*) n FROM pe_accounts WHERE deleted_at IS NOT NULL")
        ?.n,
    ).toBe(1);
    expect(f.row("SELECT count(*) n FROM pe_records")?.n).toBe(1);
    await expect(
      (await f.call("session", { headers: { cookie: who.cookie } })).json(),
    ).resolves.toMatchObject({ account: null });
    f.sqlite.exec("DROP TRIGGER fail_purge");
    expect(await purgeClosedAccount(f.db, f.now())).toBe(true);
    expect(f.row("SELECT count(*) n FROM pe_accounts")?.n).toBe(0);
  });
  it("enforces proof expiry, additional registration, removal, and one-time code recovery", async () => {
    const f = fixture(),
      who = await f.signIn("one", true),
      key = await authenticator();
    const initialRecovery = await f.register(who, key);
    const expired = await f.prove(who, key, "delete", 1);
    f.advance(300001);
    expect(
      (await f.post(who, "delete", { confirm: "delete", proof: expired }))
        .status,
    ).not.toBe(200);
    const extra = await authenticator(),
      add = await f.prove(who, key, "add", 2);
    const recovery = await f.register(who, extra, { proof: add });
    expect(recovery).not.toBe(initialRecovery);
    const remove = await f.prove(who, key, "remove", 3);
    expect(
      (
        await f.post(who, "security/remove", {
          confirm: "remove",
          credentialId: extra.id,
          proof: remove,
        })
      ).status,
    ).toBe(200);
    const last = await f.prove(who, key, "remove", 4);
    expect(
      (
        await f.post(who, "security/remove", {
          confirm: "remove",
          credentialId: key.id,
          proof: last,
        })
      ).status,
    ).not.toBe(200);
    const second = await f.signIn("one"),
      replacement = await authenticator();
    await f.register(second, replacement, { recovery });
    expect(f.row("SELECT count(*) n FROM pe_passkeys")?.n).toBe(1);
    expect(f.row("SELECT id FROM pe_passkeys")?.id).toBe(replacement.id);
    expect(
      (await f.post(second, "security/register/start", { recovery })).status,
    ).toBe(403);
    await expect(
      (await f.call("session", { headers: { cookie: who.cookie } })).json(),
    ).resolves.toMatchObject({ account: null });
    const request = await f.post(second, "security/privacy-request", {
      confirm: "request",
    });
    expect(request.status).toBe(200);
    expect(f.row("SELECT status FROM pe_privacy_requests")?.status).toBe(
      "awaiting_review",
    );
  });
});
