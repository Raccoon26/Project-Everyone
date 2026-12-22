import assert from "node:assert/strict";
import { mkdir, mkdtemp } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve, sep } from "node:path";
import { digest, token, encode } from "../infrastructure/account/http.ts";
import { migrations, migrationStatements } from "./local-d1.ts";
import { projectCloudflareAccountId } from "./cloudflare-account.ts";
import { reviewAuthenticator } from "../tests/fixtures/passkey-authenticator.ts";

const root = resolve(import.meta.dirname, "..");
const passkeys = process.argv.includes("--passkey");
const tools = resolve(process.env.PE_LOCAL_TOOLS ?? "");
const state = resolve(
  process.env.PE_LOCAL_STATE ?? join(root, ".git/dev28-runtime/oidc-miniflare"),
);
assert(tools.startsWith(root + sep) && state.startsWith(root + sep));
await mkdir(state, { recursive: true });
const runState = await mkdtemp(join(state, "run-"));
const require = createRequire(join(tools, "package.json"));
const { build } = require("esbuild");
const { Miniflare, Response: RuntimeResponse } = require("miniflare");
const worker = await build({
  entryPoints: [join(root, "infrastructure/isolated-worker.ts")],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2024",
  write: false,
});
const origin = "https://oidc-review.example";
const client = "oidc-review.apps.googleusercontent.com";
const secret = "synthetic-review-only";
const basic = "Basic " + globalThis.btoa("review:" + token());
const isolation = token();
let expectedNonce,
  expectedChallenge,
  exchangeCount = 0,
  keyRequests = 0;
const key = await globalThis.crypto.subtle.generateKey(
  {
    name: "RSASSA-PKCS1-v1_5",
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: "SHA-256",
  },
  true,
  ["sign", "verify"],
);
const jwk = await globalThis.crypto.subtle.exportKey("jwk", key.publicKey);
const text = (value) => ({ type: "text", value });
const emulator = new Miniflare({
  host: "127.0.0.1",
  cf: false,
  resourcePersistencePath: runState,
  resourceTmpPath: runState,
  telemetry: { enabled: false },
  workers: [
    {
      config: {
        name: "oidc-review",
        compatibilityDate: "2026-12-20",
        manifest: {
          mainModule: "worker.js",
          modules: {
            "worker.js": { type: "esm", contents: worker.outputFiles[0].text },
          },
        },
        env: {
          DB: { type: "d1", id: "oidc-review-local", dev: { remote: false } },
          DELETION_JOURNAL: {
            type: "d1",
            id: "oidc-review-journal",
            dev: { remote: false },
          },
          PUBLIC_ORIGIN: text(origin),
          CLOUDFLARE_ACCOUNT_ID: text(projectCloudflareAccountId),
          SYNC_ENABLED: text("1"),
          SYNC_READ_ONLY: text("1"),
          GOOGLE_CLIENT_ID: text(client),
          GOOGLE_CLIENT_SECRET: text(secret),
          AUTH_DIAGNOSTICS_ENABLED: text("1"),
          PASSKEY_ENABLED: text(passkeys ? "1" : "0"),
          ISOLATION_GOOGLE_TEST: text("1"),
          ISOLATION_ACCESS_DIGEST: text(await digest(basic)),
          ISOLATION_BROWSER_ACCESS: text(isolation),
          ISOLATION_EXPIRES: text(String(Date.now() + 600_000)),
        },
      },
      dev: {
        outboundService: {
          type: "fetcher",
          async handler(request) {
            if (request.url === "https://www.googleapis.com/oauth2/v3/certs") {
              keyRequests++;
              return RuntimeResponse.json(
                {
                  keys: [
                    { ...jwk, kid: "review-key", alg: "RS256", use: "sig" },
                  ],
                },
                { headers: { "Cache-Control": "public, max-age=1800" } },
              );
            }
            assert.equal(request.url, "https://oauth2.googleapis.com/token");
            assert.equal(request.method, "POST");
            assert.match(
              request.headers.get("content-type"),
              /application\/x-www-form-urlencoded/,
            );
            const parameters = new globalThis.URLSearchParams(
              await request.text(),
            );
            assert.equal(
              parameters.get("redirect_uri"),
              origin + "/api/account/callback",
            );
            assert.equal(parameters.get("client_id"), client);
            assert.equal(parameters.get("client_secret"), secret);
            assert.equal(
              await digest(parameters.get("code_verifier")),
              expectedChallenge,
            );
            exchangeCount++;
            if (parameters.get("code") === "review-denied")
              return RuntimeResponse.json(
                {
                  error: "invalid_grant",
                  error_description: "private-review-text",
                },
                { status: 400 },
              );
            assert.equal(parameters.get("code"), "review-code");
            const now = Math.floor(Date.now() / 1000);
            const json = (value) =>
              encode(new TextEncoder().encode(JSON.stringify(value)));
            const unsigned =
              json({ alg: "RS256", kid: "review-key" }) +
              "." +
              json({
                iss: "https://accounts.google.com",
                aud: client,
                sub: "synthetic-identity",
                nonce: expectedNonce,
                iat: now,
                exp: now + 120,
                auth_time: now,
              });
            const signature = await globalThis.crypto.subtle.sign(
              "RSASSA-PKCS1-v1_5",
              key.privateKey,
              new TextEncoder().encode(unsigned),
            );
            return RuntimeResponse.json({
              id_token: unsigned + "." + encode(new Uint8Array(signature)),
            });
          },
        },
      },
    },
  ],
});
try {
  const db = await emulator.getD1Database("DB", "oidc-review");
  const journal = await emulator.getD1Database(
    "DELETION_JOURNAL",
    "oidc-review",
  );
  for (const migration of migrations("journal"))
    await journal.batch(
      migrationStatements(migration.sql).map((sql) => journal.prepare(sql)),
    );
  for (const migration of migrations())
    await db.batch(
      migration.sql
        .split(";")
        .filter((part) => part.trim())
        .map((sql) => db.prepare(sql)),
    );
  const call = (path, init = {}) =>
    emulator.dispatchFetch(origin + path, { redirect: "manual", ...init });
  assert.equal((await call("/api/account/session")).status, 401);
  const access = await call("/api/isolation/access", {
    headers: { authorization: basic },
  });
  assert.equal(access.status, 303);
  const isolationCookie = access.headers.getSetCookie()[0].split(";")[0];
  assert.equal(isolationCookie, "__Host-pe-isolation=" + isolation);
  async function begin(code, session, csrf) {
    const cookie = [isolationCookie, session].filter(Boolean).join("; ");
    const start = await call("/api/account/start", {
      method: "POST",
      headers: {
        Origin: origin,
        Cookie: cookie,
        "Content-Type": "application/json",
        ...(csrf ? { "X-Account-CSRF": csrf } : {}),
      },
      body: JSON.stringify({
        confirm: true,
        returnTo: "/en/login/",
        ...(passkeys && !session && { enroll: true }),
      }),
    });
    assert.equal(start.status, 200);
    const parameters = new URL((await start.json()).location).searchParams;
    assert.equal(parameters.get("scope"), "openid");
    assert.equal(parameters.get("code_challenge_method"), "S256");
    if (csrf) {
      assert.equal(parameters.get("max_age"), "0");
      assert.deepEqual(JSON.parse(parameters.get("claims")), {
        id_token: { auth_time: { essential: true } },
      });
    } else assert.equal(parameters.has("claims"), false);
    expectedNonce = parameters.get("nonce");
    expectedChallenge = parameters.get("code_challenge");
    const flow = start.headers.getSetCookie()[0].split(";")[0];
    const setup = start.headers
      .getSetCookie()
      .find((value) => value.startsWith("__Host-pe_setup="))
      ?.split(";")[0];
    const callback =
      "/api/account/callback?code=" +
      code +
      "&state=" +
      parameters.get("state");
    const response = await call(callback, {
      headers: { Cookie: [cookie, flow, setup].filter(Boolean).join("; ") },
    });
    return { response, callback, flow, setup };
  }
  const t0 = performance.now();
  const failed = await begin("review-denied");
  assert.match(failed.response.headers.get("location"), /failed/);
  const first = await begin("review-code");
  assert.equal(first.response.status, 303);
  if (first.response.headers.get("location") !== "/en/login/")
    console.log(
      JSON.stringify(
        (
          await db
            .prepare(
              "SELECT stage,reason,status FROM pe_auth_diagnostics ORDER BY rowid",
            )
            .all()
        ).results,
      ),
    );
  assert.equal(first.response.headers.get("location"), "/en/login/");
  const cookies = first.response.headers.getSetCookie();
  assert.equal(cookies.length, 2);
  assert.match(cookies[1], /^__Host-pe_session=.*Secure/);
  const session = cookies[1].split(";")[0];
  const status = async (cookie) =>
    await (
      await call("/api/account/session", {
        headers: { Cookie: isolationCookie + "; " + cookie },
      })
    ).json();
  const profile = await status(
    [session, first.setup].filter(Boolean).join("; "),
  );
  assert(profile.account && profile.csrf);
  const key = passkeys ? await reviewAuthenticator(origin) : undefined;
  const post = (route, member, cookie, body) =>
    call("/api/account/" + route, {
      method: "POST",
      headers: {
        Origin: origin,
        Cookie: isolationCookie + "; " + cookie,
        "Content-Type": "application/json",
        "X-Account-CSRF": member.csrf,
        "X-Account-Target": member.account,
      },
      body: JSON.stringify({ account: member.account, ...body }),
    });
  if (key) {
    assert.equal(profile.security.canSetup, true);
    assert.equal(
      (await post("security/register/start", profile, session, {})).status,
      403,
    );
    const setupCookie = [session, first.setup].join("; ");
    const start = await post(
      "security/register/start",
      profile,
      setupCookie,
      {},
    );
    assert.equal(start.status, 200);
    const registration = await start.json();
    const finish = await post(
      "security/register/finish",
      profile,
      setupCookie,
      { credential: await key.register(registration.challenge) },
    );
    assert.equal(finish.status, 200);
    assert.match((await finish.json()).recovery, /^[A-Za-z0-9_-]{43}$/);
  }
  assert.equal(
    (
      await call(first.callback, {
        headers: { Cookie: isolationCookie + "; " + first.flow },
      })
    ).headers
      .get("location")
      .includes("failed"),
    true,
  );
  const renewal = await begin("review-code", session, profile.csrf);
  const rotated = renewal.response.headers.getSetCookie()[1].split(";")[0];
  assert.notEqual(rotated, session);
  assert.equal((await status(session)).account, null);
  assert.equal((await status(rotated)).account, profile.account);
  assert.equal((await status(rotated)).fresh, true);
  const diagnostics = (
    await db
      .prepare("SELECT stage,reason FROM pe_auth_diagnostics ORDER BY rowid")
      .all()
  ).results;
  assert(diagnostics.some((e) => e.reason === "invalid_grant"));
  assert.equal(
    diagnostics.filter((e) => e.stage === "callback_completed").length,
    2,
  );
  assert.equal(
    (await db.prepare("SELECT count(*) n FROM pe_accounts").first()).n,
    1,
  );
  assert.equal(
    (await db.prepare("SELECT count(*) n FROM pe_sessions").first()).n,
    1,
  );
  if (key) {
    const verify = async (member, cookie, purpose, counter) => {
      const start = await post("security/verify/start", member, cookie, {
        purpose,
      });
      assert.equal(start.status, 200);
      const { challenge } = await start.json();
      const finish = await post("security/verify/finish", member, cookie, {
        purpose,
        credential: await key.verify(challenge, counter),
      });
      assert.equal(finish.status, 200);
      return (await finish.json()).proof;
    };
    const member = await status(rotated);
    const second = await begin("review-code");
    const secondCookie = second.response.headers
      .getSetCookie()[1]
      .split(";")[0];
    assert.equal((await status(secondCookie)).account, member.account);
    const revoke = await verify(member, rotated, "revoke", 1);
    assert.equal(
      (
        await post("delete", member, rotated, {
          confirm: "delete",
          proof: revoke,
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await post("revoke", member, rotated, {
          confirm: "revoke",
          proof: revoke,
        })
      ).status,
      200,
    );
    assert.equal((await status(secondCookie)).account, null);
    const retry = await begin("review-code");
    const retryCookie = retry.response.headers.getSetCookie()[1].split(";")[0];
    const newMember = await status(retryCookie);
    const deletion = await verify(newMember, retryCookie, "delete", 2);
    assert.equal(
      (
        await post("delete", newMember, retryCookie, {
          confirm: "delete",
          proof: deletion,
        })
      ).status,
      200,
    );
    assert.equal((await status(retryCookie)).account, null);
    for (const table of [
      "pe_accounts",
      "pe_sessions",
      "pe_passkeys",
      "pe_recovery",
      "pe_security_proofs",
      "pe_security_challenges",
    ]) {
      assert.equal(
        (await db.prepare("SELECT count(*) n FROM " + table).first()).n,
        0,
      );
    }
  }
  assert.equal(
    keyRequests,
    1,
    "Warm Worker reuses only completed signing keys",
  );
  console.log(
    JSON.stringify({
      callbackCases: 4,
      exchanges: exchangeCount,
      keyRequests,
      diagnosticEvents: diagnostics.length,
      elapsedMs: Math.round(performance.now() - t0),
      separateCookies: true,
      rotation: true,
      ...(passkeys && {
        passkeyRegistration: true,
        passkeyVerification: true,
        allSessionRevocation: true,
        physicalDeletion: true,
      }),
    }),
  );
} finally {
  await emulator.dispose();
}
