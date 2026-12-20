import assert from "node:assert/strict";
import { mkdir, mkdtemp } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium } from "@playwright/test";
import {
  initializeIsolationLedger,
  IsolationLedger,
} from "./isolation-budget.ts";
import { createIsolationGateway } from "./isolation-gateway.ts";
import { projectCloudflareAccountId } from "./cloudflare-account.ts";

const directory = resolve("test-results/isolation-browser");
await mkdir(directory, { recursive: true });
const file = join(await mkdtemp(join(directory, "run-")), "ledger.sqlite");
const upstream = "https://local-test.example.invalid";
initializeIsolationLedger(file, {
  accountId: projectCloudflareAccountId,
  origin: upstream,
  profile: "Free",
  approvedLimit: 100,
  approvedReads: 1000,
  approvedWrites: 1000,
});
const ledger = new IsolationLedger(file, upstream);
const { key } = ledger.reserve(
  "browser",
  12,
  { reads: 0, writes: 0 },
  { at: Date.now(), requests: 0, reads: 0, writes: 0 },
);
let forwarded = 0;
const gateway = await createIsolationGateway(
  {
    limit: 12,
    attempt: (kind) => ledger.attempt("browser", key, kind),
    complete: (seq, status, reads, writes) =>
      ledger.complete("browser", key, seq, status, reads, writes),
    finish: () => {},
    snapshot: () => ledger.snapshot(),
  },
  upstream,
  "Basic synthetic",
  async (target, init) => {
    assert.equal(init.redirect, "manual");
    forwarded++;
    const path = new URL(target).pathname;
    if (path === "/")
      return new globalThis.Response(
        '<!doctype html><img src="/image"><script src="/application.js"></script>',
        { headers: { "Content-Type": "text/html" } },
      );
    if (path === "/application.js")
      return new globalThis.Response(
        'Promise.all([fetch("/api/data"),navigator.serviceWorker.register("/sw.js")]).then(()=>navigator.serviceWorker.ready).then(()=>fetch("/loop")).catch(()=>{}).finally(()=>document.body.dataset.done="yes");',
        { headers: { "Content-Type": "application/javascript" } },
      );
    if (path === "/sw.js")
      return new globalThis.Response(
        'self.addEventListener("install",event=>event.waitUntil(fetch("/sw-resource")));self.addEventListener("activate",event=>event.waitUntil(self.clients.claim()));',
        { headers: { "Content-Type": "application/javascript" } },
      );
    if (path === "/loop")
      return new globalThis.Response(null, {
        status: 302,
        headers: { Location: "/loop" },
      });
    return new globalThis.Response("synthetic");
  },
);
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ serviceWorkers: "allow" });
  const page = await context.newPage();
  await page.goto(gateway.origin);
  await page.waitForFunction(() => document.body.dataset.done === "yes");
  const result = ledger.snapshot();
  assert.equal(forwarded, 12);
  assert.equal(result.state.observed, 12);
  assert(result.attempts.some((item) => item.kind === "service-worker"));
  assert(result.attempts.some((item) => item.outcome === "302"));
  assert(gateway.stats().errors >= 1);
  console.log(
    JSON.stringify({
      forwarded,
      attempts: result.attempts,
      gateway: gateway.stats(),
    }),
  );
} finally {
  await browser.close();
  await gateway.close();
  ledger.close();
}
