import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { PackedReader } from "../packages/content-schema/src/packed-assets.ts";
import { sha256 } from "../packages/content-schema/src/canonical.ts";
import { isolatedPlan } from "./prepare-isolated-validation.ts";
import { reserveRemoteRun } from "./isolation-budget.ts";
import { budgetedFetch, createIsolationGateway } from "./isolation-gateway.ts";

const origin = process.env.PE_ISOLATED_ORIGIN ?? "";
const url = new URL(origin);
assert(
  url.origin === origin &&
    url.protocol === "https:" &&
    url.hostname.startsWith(isolatedPlan.worker + ".") &&
    /^[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/u.test(url.hostname),
);
const runtime = new URL("../.git/dev27-runtime/", import.meta.url);
const credentials = JSON.parse(
  await readFile(new URL("isolated-credentials.json", runtime), "utf8"),
);
const preparation = JSON.parse(
  await readFile(new URL("review-prep.log", runtime), "utf8"),
);
assert(credentials.expires > Date.now());
const run = reserveRemoteRun(
  fileURLToPath(new URL("remote-budget.sqlite", runtime)),
  origin,
  260,
);
let requests = 0,
  external = 0,
  directBytes = 0;
const cacheStatuses = new Map();
const request = async (path) => {
  assert(
    path.startsWith("/packed-assets/") &&
      new URL(origin + path).origin === origin,
  );
  requests++;
  const result = await budgetedFetch(run, origin, path, "poll", {
    headers: { Authorization: credentials.authorization },
  });
  const status = result.headers.get("CF-Cache-Status") ?? "absent";
  cacheStatuses.set(status, (cacheStatuses.get(status) ?? 0) + 1);
  const body = await result.arrayBuffer();
  directBytes += body.byteLength;
  return new globalThis.Response(body, {
    status: result.status,
    headers: result.headers,
  });
};
const pointer = async () => {
  const r = await request("/packed-assets/active.json");
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("Cache-Control"), "private, no-store");
  return r.json();
};
async function waitForRelease(release, withdrawn = false) {
  const start = performance.now();
  for (let i = 0; i < 32; i++) {
    const value = await pointer();
    if (
      value.release === release &&
      value.withdrawn.includes(preparation.revoked) === withdrawn
    )
      return { value, elapsedMs: performance.now() - start };
    await new Promise((resolve) => globalThis.setTimeout(resolve, 500));
  }
  throw Error("Release change not observed within bounded polling");
}
const reader = () =>
  new PackedReader(async (path) => {
    const r = await request(path);
    assert.equal(r.status, 200);
    return new Uint8Array(await r.arrayBuffer());
  }, true);
const browser = await chromium.launch();
let gateway,
  passed = false;
try {
  gateway = await createIsolationGateway(
    run,
    origin,
    credentials.authorization,
  );
  const context = await browser.newContext({
    serviceWorkers: "block",
  });
  await context.route("**/*", async (route) => {
    if (new URL(route.request().url()).origin !== gateway.origin) {
      external++;
      await route.abort();
      return;
    }
    await route.continue();
  });
  const page = await context.newPage();
  const initial = await pointer();
  assert.equal(initial.release, "dev27-initial");
  await page.goto(
    gateway.origin + "/en/search/?library=1&sq=two+fractions&s-kind=question",
  );
  const link = page
    .locator("[data-library-list]")
    .getByRole("link", { name: "Two fractions", exact: true });
  await link.waitFor({ timeout: 30000 });
  await writeFile(
    new URL("release-ready.json", runtime),
    JSON.stringify({ ready: true, at: new Date().toISOString() }),
  );
  const update = await waitForRelease("dev27-update");
  const added = await reader().get(preparation.extraPath, 512 * 1024);
  assert.equal(sha256(added), preparation.revoked);
  const staleStart = performance.now();
  await page.locator("[data-library-form] button[type=submit]").click();
  await link.waitFor({ state: "hidden", timeout: 30000 });
  await page
    .locator('[data-library-results][aria-busy="false"]')
    .waitFor({ state: "attached" });
  await page
    .locator("[data-library-status]")
    .filter({ hasText: /Reload/u })
    .waitFor({ timeout: 30000 });
  const staleDetectionMs = performance.now() - staleStart;
  const reload = performance.now();
  await page.reload();
  await link.waitFor({ timeout: 30000 });
  const reloadMs = performance.now() - reload;
  await writeFile(
    new URL("release-update-checked.json", runtime),
    JSON.stringify({
      update: true,
      at: new Date().toISOString(),
      staleDetectionMs,
      reloadMs,
    }),
  );
  const rollback = await waitForRelease("dev27-initial", true);
  const inactive = await request(
    "/packed-assets/objects/" + update.value.manifest.sha256 + ".bin",
  );
  assert.equal(inactive.status, 404);
  await assert.rejects(reader().get(preparation.extraPath, 512 * 1024));
  assert.equal(rollback.value.manifest.sha256, initial.manifest.sha256);
  await context.close();
  console.log(
    JSON.stringify({
      updateObservedMs: update.elapsedMs,
      staleDetectionMs,
      reloadMs,
      rollbackObservedMs: rollback.elapsedMs,
      withdrawn: true,
      inactiveStatus: inactive.status,
      requests: requests + gateway.stats().requests,
      bodyBytes: directBytes + gateway.stats().bytes,
      cacheStatuses: Object.fromEntries(cacheStatuses),
      external,
      errors: 0,
    }),
  );
  assert.equal(external, 0);
  assert.equal(gateway.stats().errors, 0);
  passed = true;
} finally {
  await browser.close();
  if (gateway) await gateway.close();
  run.finish(passed);
}
