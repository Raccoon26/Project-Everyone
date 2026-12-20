import assert from "node:assert/strict";
import { mkdir, mkdtemp } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve, sep } from "node:path";
import { digest, token, encode } from "../infrastructure/account/http.ts";
import { migrations } from "./local-d1.ts";
import { projectCloudflareAccountId } from "./cloudflare-account.ts";

const root = resolve(import.meta.dirname, "..");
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
  exchangeCount = 0;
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
          PUBLIC_ORIGIN: text(origin),
          CLOUDFLARE_ACCOUNT_ID: text(projectCloudflareAccountId),
          SYNC_ENABLED: text("1"),
          SYNC_READ_ONLY: text("1"),
          GOOGLE_CLIENT_ID: text(client),
          GOOGLE_CLIENT_SECRET: text(secret),
          AUTH_DIAGNOSTICS_ENABLED: text("1"),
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
            if (request.url === "https://www.googleapis.com/oauth2/v3/certs")
              return RuntimeResponse.json({
                keys: [{ ...jwk, kid: "review-key", alg: "RS256", use: "sig" }],
              });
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
      body: JSON.stringify({ confirm: true, returnTo: "/en/login/" }),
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
    const callback =
      "/api/account/callback?code=" +
      code +
      "&state=" +
      parameters.get("state");
    const response = await call(callback, {
      headers: { Cookie: cookie + "; " + flow },
    });
    return { response, callback, flow };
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
  const profile = await status(session);
  assert(profile.account && profile.csrf);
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
  console.log(
    JSON.stringify({
      callbackCases: 4,
      exchanges: exchangeCount,
      diagnosticEvents: diagnostics.length,
      elapsedMs: Math.round(performance.now() - t0),
      separateCookies: true,
      rotation: true,
    }),
  );
} finally {
  await emulator.dispose();
}
