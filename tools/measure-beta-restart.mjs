import assert from "node:assert/strict";
import { mkdir, mkdtemp } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { chromium, expect } from "@playwright/test";
import { createReviewServer, productRoot } from "./design-review-server.mjs";

const workspace = resolve(".");
const runtime = resolve(
  process.env.PE_TEST_OUTPUT ?? ".git/dev24-runtime/results",
);
assert(runtime.startsWith(workspace + sep), "Use a profile inside the project");
await mkdir(runtime, { recursive: true });
const profile = await mkdtemp(resolve(runtime, "beta-restart-"));
const server = createReviewServer(productRoot);
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;
const requests = [];
const launch = async (offline) => {
  const context = await chromium.launchPersistentContext(profile, {
    offline,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    args: ["--disable-background-networking", "--disable-crashpad"],
  });
  context.on("request", (request) => requests.push(request.url()));
  return context;
};
let context;
try {
  context = await launch(false);
  const page = context.pages()[0];
  await page.goto(origin + "/en/offline/");
  await expect(page.locator("[data-offline-check]")).toBeEnabled({
    timeout: 15000,
  });
  await page.waitForFunction(
    () => !!globalThis.navigator.serviceWorker.controller,
  );
  await page.goto(origin + "/en/my-learning/notes/");
  await page.locator("[data-pg-editor] > summary").tap();
  await page.getByLabel("Title", { exact: true }).fill("Restart rehearsal");
  await page
    .getByLabel("Note text")
    .fill("Synthetic local note survives restart");
  await expect(page.locator(".pg-list")).toContainText(
    "Synthetic local note survives restart",
  );
  await context.close();
  context = undefined;
  const start = performance.now();
  context = await launch(true);
  const restored = context.pages()[0];
  await restored.goto(origin + "/en/my-learning/notes/");
  await expect(restored.locator(".pg-list")).toContainText(
    "Synthetic local note survives restart",
  );
  const recoveryMs = performance.now() - start;
  await restored.setViewportSize({ width: 844, height: 390 });
  assert(
    await restored.evaluate(
      () => document.documentElement.scrollWidth <= globalThis.innerWidth,
    ),
  );
  // Rehearse an application clock one day later without reconnecting.
  await restored.clock.setSystemTime(
    new Date(Date.now() + 24 * 60 * 60 * 1000),
  );
  await restored.reload();
  await expect(restored.locator(".pg-list")).toContainText(
    "Synthetic local note survives restart",
  );
  await context.setOffline(false);
  await restored.reload();
  await expect(restored.locator(".pg-list")).toContainText(
    "Synthetic local note survives restart",
  );
  assert(requests.every((url) => url.startsWith(origin + "/")));
  console.log(
    JSON.stringify({
      recoveryMs,
      touch: true,
      rotated: true,
      externalRequests: 0,
      recovered: true,
      simulatedOfflineClockHours: 24,
      profile,
    }),
  );
} finally {
  await context?.close();
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
}
