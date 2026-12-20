import { afterEach, describe, expect, it, vi } from "vitest";
import { createAccountService } from "../../infrastructure/account/service.ts";
import { digest, token } from "../../infrastructure/account/http.ts";
import type { CallbackEvent } from "../../infrastructure/account/diagnostics.ts";
import {
  OidcFailure,
  type IdentityProvider,
} from "../../infrastructure/account/oidc.ts";
import { d1Accounts } from "../../infrastructure/sync/account-repository.ts";
import {
  d1AuthDiagnostics,
  pruneAuthDiagnostics,
} from "../../infrastructure/sync/auth-diagnostics.ts";
import { localD1 } from "../../tools/local-d1.ts";

const origin = "https://review.example";
const now = 1_800_000_000_000;
const locals: ReturnType<typeof localD1>[] = [];
afterEach(() => locals.splice(0).forEach((local) => local.close()));

function setup(provider?: IdentityProvider) {
  const local = localD1();
  locals.push(local);
  const events: CallbackEvent[] = [];
  const store = d1Accounts(local.db);
  const service = createAccountService(
    origin,
    provider ?? {
      authorization: (parameters) =>
        new URL("https://accounts.google.com/?" + parameters),
      exchange: async () => ({
        issuer: "https://accounts.google.com",
        subject: "synthetic-subject",
        authenticatedAt: now,
      }),
    },
    {
      now: () => now,
      store,
      diagnostics: async (event) => {
        events.push(event);
        await d1AuthDiagnostics(local.db)(event);
      },
    },
  );
  const count = (table: "pe_accounts" | "pe_sessions" | "pe_flows") =>
    local.sqlite.prepare("SELECT count(*) n FROM " + table).get()?.n;
  const begin = async () => {
    const state = token();
    await store.addFlow(
      await digest(state),
      {
        started: now,
        nonce: token(),
        verifier: token(),
        returnTo: "/en/login/",
      },
      now - 300_000,
    );
    return state;
  };
  const callback = (
    state: string,
    query = "code=synthetic-code&state=" + state,
    cookie = "__Host-pe_flow=" + state,
  ) =>
    service(
      new Request(origin + "/api/account/callback?" + query, {
        headers: { cookie },
      }),
    );
  return { ...local, events, store, count, begin, callback, service };
}

describe("callback diagnostics and atomic first sign-in", () => {
  it("returns distinct secure cookies, creates one account and session, and rejects replay", async () => {
    const ctx = setup();
    const state = await ctx.begin();
    const result = await ctx.callback(state);
    expect(result.status).toBe(303);
    expect(result.headers.get("location")).toBe("/en/login/");
    expect(result.headers.get("cache-control")).toBe("no-store");
    const cookies = result.headers.getSetCookie();
    expect(cookies).toHaveLength(2);
    expect(cookies[0]).toContain("__Host-pe_flow=;");
    expect(cookies[1]).toMatch(
      /^__Host-pe_session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax; Secure/,
    );
    expect(ctx.count("pe_accounts")).toBe(1);
    expect(ctx.count("pe_sessions")).toBe(1);
    const session = await ctx.service(
      new Request(origin + "/api/account/session", {
        headers: { cookie: cookies[1]!.split(";")[0]! },
      }),
    );
    expect((await session.json()).account).toMatch(/^[a-f0-9-]{36}$/u);
    expect((await ctx.callback(state)).headers.get("location")).toContain(
      "failed",
    );
    expect(ctx.count("pe_accounts")).toBe(1);
    expect(ctx.count("pe_sessions")).toBe(1);
    expect(ctx.events.map((e) => e.stage)).toContain("callback_completed");
    expect(ctx.events.at(-1)?.reason).toBe("missing_or_expired_flow");
  });
  it.each(["missing", "different", "duplicate", "denied"])(
    "rejects %s state/code without a session",
    async (kind) => {
      const ctx = setup();
      const state = await ctx.begin();
      const query =
        kind === "missing"
          ? "code=x"
          : kind === "different"
            ? "code=x&state=other"
            : kind === "duplicate"
              ? "code=x&state=" + state + "&state=" + state
              : "error=access_denied&state=" + state;
      expect(
        (await ctx.callback(state, query)).headers.get("location"),
      ).toContain("failed");
      expect(ctx.count("pe_accounts")).toBe(0);
      expect(ctx.count("pe_sessions")).toBe(0);
      expect(ctx.events.at(-1)?.stage).toBe("state_validation_failed");
    },
  );
  it("rolls back the new account on a session write failure", async () => {
    const ctx = setup();
    ctx.sqlite.exec(
      "CREATE TRIGGER fail_session BEFORE INSERT ON pe_sessions BEGIN SELECT RAISE(ABORT,'synthetic-private-error'); END",
    );
    expect(
      (await ctx.callback(await ctx.begin())).headers.get("location"),
    ).toContain("failed");
    expect(ctx.count("pe_accounts")).toBe(0);
    expect(ctx.count("pe_sessions")).toBe(0);
    expect(ctx.events.at(-1)).toMatchObject({
      stage: "account_create_failed",
      reason: "atomic_account_session_failed",
    });
    expect(JSON.stringify(ctx.events)).not.toContain("synthetic-private-error");
    ctx.sqlite.exec("DROP TRIGGER fail_session");
    expect(
      (await ctx.callback(await ctx.begin())).headers.get("location"),
    ).toBe("/en/login/");
    ctx.sqlite.exec(
      "CREATE TRIGGER fail_session BEFORE INSERT ON pe_sessions BEGIN SELECT RAISE(ABORT,'synthetic-private-error'); END",
    );
    expect(
      (await ctx.callback(await ctx.begin())).headers.get("location"),
    ).toContain("failed");
    expect(ctx.events.at(-1)?.stage).toBe("session_write_failed");
    expect(ctx.count("pe_accounts")).toBe(1);
    expect(ctx.count("pe_sessions")).toBe(1);
  });
  it("rejects a missing flow cookie and a database failure without creating an account", async () => {
    const ctx = setup();
    const state = await ctx.begin();
    expect(
      (await ctx.callback(state, "code=x&state=" + state, "")).headers.get(
        "location",
      ),
    ).toContain("failed");
    ctx.sqlite.exec(
      "CREATE TRIGGER fail_flow BEFORE DELETE ON pe_flows BEGIN SELECT RAISE(ABORT,'local failure'); END",
    );
    expect((await ctx.callback(state)).headers.get("location")).toContain(
      "failed",
    );
    expect(ctx.events.at(-1)).toMatchObject({
      stage: "state_validation_failed",
      reason: "database_failure",
    });
    expect(ctx.count("pe_accounts")).toBe(0);
    expect(ctx.count("pe_sessions")).toBe(0);
  });
  it("does not commit a session when construction of its cookie fails", async () => {
    const ctx = setup();
    const append = Headers.prototype.append;
    const mock = vi
      .spyOn(Headers.prototype, "append")
      .mockImplementation(function (this: Headers, name, value) {
        if (
          name.toLowerCase() === "set-cookie" &&
          value.startsWith("__Host-pe_session=")
        )
          throw Error("local cookie construction failure");
        append.call(this, name, value);
      });
    try {
      expect(
        (await ctx.callback(await ctx.begin())).headers.get("location"),
      ).toContain("failed");
      expect(ctx.events.at(-1)).toMatchObject({
        stage: "session_cookie_failed",
        reason: "invalid_cookie_response",
      });
      expect(ctx.count("pe_accounts")).toBe(0);
      expect(ctx.count("pe_sessions")).toBe(0);
    } finally {
      mock.mockRestore();
    }
  });
  it("consumes a concurrent duplicate callback only once", async () => {
    const ctx = setup();
    const state = await ctx.begin();
    const results = await Promise.all([
      ctx.callback(state),
      ctx.callback(state),
    ]);
    expect(
      results
        .map((result) => result.headers.get("location")?.includes("failed"))
        .sort(),
    ).toEqual([false, true]);
    expect(ctx.count("pe_accounts")).toBe(1);
    expect(ctx.count("pe_sessions")).toBe(1);
  });
  it("reports a safe provider error and expires diagnostic evidence", async () => {
    const ctx = setup({
      authorization: () => new URL(origin),
      exchange: async () => {
        throw new OidcFailure(
          "token_exchange_failed",
          "invalid_grant",
          "sensitive-value",
          400,
        );
      },
    });
    const state = await ctx.begin();
    await ctx.callback(state);
    const rows = ctx.sqlite.prepare("SELECT * FROM pe_auth_diagnostics").all();
    expect(rows).toHaveLength(3);
    expect(rows.at(-1)).toMatchObject({
      stage: "token_exchange_failed",
      reason: "invalid_grant",
      status: 400,
    });
    expect(JSON.stringify(rows)).not.toContain(state);
    expect(JSON.stringify(rows)).not.toContain("sensitive-value");
    await pruneAuthDiagnostics(ctx.db, now + 3_600_000);
    expect(
      ctx.sqlite.prepare("SELECT count(*) n FROM pe_auth_diagnostics").get()?.n,
    ).toBe(0);
  });
});
