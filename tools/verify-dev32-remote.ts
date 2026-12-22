import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { dev32Plan } from "./prepare-isolated-validation.ts";
import { reserveRemoteRun } from "./isolation-budget.ts";
import { budgetedFetch } from "./isolation-gateway.ts";
import { reviewAuthenticator } from "../tests/fixtures/passkey-authenticator.ts";

const root = resolve(import.meta.dirname, "../.git/dev32-runtime");
const origin = process.env.PE_ISOLATED_ORIGIN ?? "";
const address = new URL(origin);
assert(
  address.origin === origin &&
    address.protocol === "https:" &&
    address.hostname.startsWith(dev32Plan.worker + ".") &&
    /^[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/u.test(address.hostname),
);
const c = JSON.parse(
  await readFile(join(root, "isolated-credentials.json"), "utf8"),
);
const run = reserveRemoteRun(join(root, "remote-budget.sqlite"), origin, 110, {
  reads: 6000,
  writes: 1000,
});
const cookie = `__Host-pe_session=${c.session}; __Host-pe_setup=${c.setup}`;
const auth = await reviewAuthenticator(origin);
const times: Record<string, number[]> = {};
let requests = 0,
  reads = 0,
  writes = 0,
  success = false;
async function call(
  path: string,
  status: number,
  body?: object,
  authenticate = true,
  session = true,
  extra: Record<string, string> = {},
) {
  const headers = new Headers({
    ...(authenticate && { Authorization: c.authorization }),
    ...(session && { Cookie: cookie }),
    ...(body && {
      Origin: origin,
      "Content-Type": "application/json",
      "X-Account-Csrf": c.csrf,
      "X-Account-Target": c.id,
    }),
    ...extra,
  });
  const start = performance.now();
  const response = await budgetedFetch(run, origin, path, "api", {
    method: body ? "POST" : "GET",
    headers,
    ...(body && { body: JSON.stringify({ account: c.id, ...body }) }),
  });
  requests++;
  reads += Number(response.headers.get("X-PE-D1-Reads") ?? 0);
  writes += Number(response.headers.get("X-PE-D1-Writes") ?? 0);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  assert.equal(response.status, status, path);
  const data = await response.json();
  (times[path] ??= []).push(performance.now() - start);
  return data;
}
const base = "/api/account/";
try {
  await call(base + "session", 401, undefined, false, false);
  for (let i = 0; i < 10; i++) {
    assert.equal(
      (await call(base + "session", 200, undefined, true, false)).account,
      null,
    );
    assert.equal((await call(base + "session", 200)).account, c.id);
    await call(base + "sync/pull", 200, {
      version: 1,
      confirm: true,
      cursor: 0,
    });
    await call(base + "sync/push", 503, {
      version: 1,
      confirm: true,
      events: [],
    });
    await call(base + "sync/pull", 403, {}, true, true, {
      Origin: "https://invalid.example",
    });
  }
  await call(base + "sync/pull", 409, {}, true, true, {
    "X-Account-Target": "other",
  });
  await call(base + "start", 404, {});
  const registration = await call(base + "security/register/start", 200, {});
  await call(base + "security/register/finish", 200, {
    credential: await auth.register(registration.challenge),
  });
  const status = await call(base + "session", 200);
  assert.equal(status.security.credentials.length, 1);
  assert.equal(status.security.canSetup, false);
  for (let i = 1; i <= 5; i++) {
    const options = await call(base + "security/verify/start", 200, {
      purpose: "revoke",
    });
    await call(base + "security/verify/finish", 200, {
      purpose: "revoke",
      credential: await auth.verify(options.challenge, i),
    });
  }
  const opts = await call(base + "security/verify/start", 200, {
    purpose: "delete",
  });
  const proof = (
    await call(base + "security/verify/finish", 200, {
      purpose: "delete",
      credential: await auth.verify(opts.challenge, 6),
    })
  ).proof;
  await call(base + "delete", 200, { confirm: "delete", proof });
  assert.equal((await call(base + "session", 200)).account, null);
  success = true;
} finally {
  run.finish(success);
  const q = (values: number[], p: number) =>
    Math.round(
      [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1]!,
    );
  console.log(
    JSON.stringify({
      success,
      requests,
      reads,
      writes,
      wallByPath: Object.entries(times).map(([path, values]) => ({
        path,
        n: values.length,
        p50: q(values, 0.5),
        p95: q(values, 0.95),
      })),
    }),
  );
}
