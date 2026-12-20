import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium, firefox, webkit, expect } from "@playwright/test";
import { isolatedPlan } from "./prepare-isolated-validation.ts";
import { reserveRemoteRun } from "./isolation-budget.ts";
import { createIsolationGateway } from "./isolation-gateway.ts";

const upstream = process.env.PE_ISOLATED_ORIGIN ?? "";
const address = new URL(upstream);
assert(
  address.origin === upstream &&
    address.protocol === "https:" &&
    address.hostname.startsWith(isolatedPlan.worker + ".") &&
    /^[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/u.test(address.hostname),
);
const runtime = new URL("../.git/dev27-runtime/", import.meta.url);
const credentials = JSON.parse(
  await readFile(new URL("isolated-credentials.json", runtime), "utf8"),
);
assert(credentials.expires > Date.now());
const engines = { chromium, firefox, webkit };
const selected = process.env.PE_ISOLATED_ENGINE ?? "chromium",
  width = Number(process.env.PE_ISOLATED_WIDTH ?? 390);
assert(Object.hasOwn(engines, selected) && [320, 390, 1920].includes(width));
const mode = process.argv.includes("--packed")
  ? "packed"
  : process.argv.includes("--offline")
    ? "offline"
    : process.argv.includes("--detail")
      ? "detail"
      : process.argv.includes("--proof")
        ? "proof"
        : process.argv.includes("--translation")
          ? "translation"
          : "product";
const run = reserveRemoteRun(
  fileURLToPath(new URL("remote-budget.sqlite", runtime)),
  upstream,
  Number(
    process.env.PE_ISOLATED_CLIENT_LIMIT ?? (mode === "packed" ? 130 : 80),
  ),
  { reads: 0, writes: 0 },
);
let gateway,
  browser,
  external = 0,
  errors = 0,
  passed = false;
const rows = [];
try {
  gateway = await createIsolationGateway(
    run,
    upstream,
    credentials.authorization,
  );
  const local = gateway.origin;
  browser = await engines[selected].launch();
  const context = await browser.newContext({
    viewport: { width, height: width === 1920 ? 900 : 720 },
    serviceWorkers: mode === "offline" ? "allow" : "block",
  });
  await context.route("**/*", async (route) => {
    if (new URL(route.request().url()).origin !== local) {
      external++;
      await route.abort();
      return;
    }
    await route.continue();
  });
  const page = await context.newPage();
  page.on("response", (response) => {
    if (response.status() >= 400 && !response.url().includes("/api/account/"))
      errors++;
  });
  if (selected === "chromium" && width === 320) {
    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 80,
      downloadThroughput: 625000,
      uploadThroughput: 125000,
    });
  }
  const timing = () => ({ at: performance.now(), ...gateway.stats() });
  const difference = (before) => ({
    ms: performance.now() - before.at,
    requests: gateway.stats().requests - before.requests,
    bodyBytes: gateway.stats().bytes - before.bytes,
  });
  if (mode === "packed" || mode === "detail") {
    if (mode === "packed") {
      const beginning = timing();
      await page.goto(
        local + "/en/search/?library=1&sq=two+fractions&s-kind=question",
      );
      const link = page
        .locator("[data-library-list]")
        .getByRole("link", { name: "Two fractions", exact: true });
      await link.waitFor({ timeout: 30000 });
      rows.push({ action: "search", ...difference(beginning) });
      const detail = timing();
      await link.click();
      await page
        .locator("[data-bank-heading]")
        .filter({ hasText: "Two fractions" })
        .waitFor();
      rows.push({ action: "detail", ...difference(detail) });
    } else {
      const detail = timing();
      await page.goto(
        local + "/en/practice/?item=question%3Adev08-1&revision=1",
      );
      await page
        .locator("[data-bank-heading]")
        .filter({ hasText: "Two fractions" })
        .waitFor();
      rows.push({ action: "detail", ...difference(detail) });
    }
    await page.getByRole("radio", { name: "One third" }).check();
    const answer = timing();
    await page.locator("[data-bank-review]").click();
    await page.locator("[data-bank-submit]").click();
    await page
      .locator("[data-gr-summary]")
      .getByRole("button", { name: /Two fractions/u })
      .click();
    await page
      .getByRole("button", { name: "View answer and explanation" })
      .click();
    await page
      .locator("[data-gr-feedback]")
      .filter({ hasText: "Three sixths is larger" })
      .waitFor();
    rows.push({ action: "answer", ...difference(answer) });
  } else if (mode === "proof") {
    const marker = timing();
    await page.goto(local + "/en/practice/");
    await page.locator("[data-bank-form] [name=type]").selectOption("proof");
    await page.locator("[data-bank-form] [name=count]").fill("1");
    await page.locator("[data-bank-form] [name=seed]").fill("314");
    await page.locator("[data-bank-form] button[type=submit]").click();
    await page
      .locator("[data-bank-fields] textarea")
      .fill("Suppose there is a common element.");
    await page
      .getByRole("button", { name: "Study solution or rubric" })
      .click();
    await expect(page.locator("[data-gr-feedback]")).toContainText(
      "Self-review criteria",
    );
    await expect(page.locator("[data-gr-feedback]")).toContainText(
      "Explain the contradiction",
    );
    rows.push({ action: "written-answer-and-rubric", ...difference(marker) });
  } else if (mode === "translation") {
    const marker = timing();
    await page.goto(
      local +
        "/en/practice/?item=question%3Adev08-1&revision=1&language=ja&translation=translation%3Adev22-fixture-fraction-ja%401",
    );
    await expect(page.locator("[data-bank-heading]")).toHaveText(
      "二つの分数を比べる",
    );
    await page.locator("[data-gr-hint]").click();
    await expect(page.locator("[data-gr-hints]")).toContainText("同じ分母");
    await page.getByRole("radio", { name: "2分の1" }).check();
    await page.locator("[data-gr-check]").click();
    const feedback = page.locator("[data-gr-feedback]");
    await expect(feedback).toHaveAttribute(
      "data-gr-translation",
      "translation:dev22-fixture-fraction-feedback-ja@1",
    );
    await expect(feedback).toContainText("6分の3のほうが大きくなります。");
    rows.push({
      action: "exact-translated-question-feedback",
      ...difference(marker),
    });
  } else if (mode === "offline") {
    await page.goto(local + "/en/offline/");
    // Protected assets cannot be admitted to the public service-worker cache.
    // The browser's local learning record remains independent of delivery.
    // A failed install can cancel remaining parallel fetches. Verify that no
    // protected response is admitted, including in an empty cache container.
    await expect
      .poll(() => gateway.stats().kinds["service-worker"] ?? 0)
      .toBeGreaterThan(1);
    await page.waitForFunction(async () => {
      const registrations =
        await globalThis.navigator.serviceWorker.getRegistrations();
      const names = (await globalThis.caches.keys()).filter((name) =>
        name.startsWith("pe15-shell-"),
      );
      const entries = await Promise.all(
        names.map(
          async (name) =>
            (await (await globalThis.caches.open(name)).keys()).length,
        ),
      );
      return (
        registrations.every(
          (registration) =>
            !registration.installing &&
            !registration.active &&
            !registration.waiting,
        ) && entries.every((count) => count === 0)
      );
    });
    const before = await page.evaluate(async () => {
      const names = (await globalThis.caches.keys()).filter((name) =>
        name.startsWith("pe15-shell-"),
      );
      const entries = await Promise.all(
        names.map(
          async (name) =>
            (await (await globalThis.caches.open(name)).keys()).length,
        ),
      );
      return {
        cacheContainers: names.length,
        cacheEntries: entries.reduce((sum, count) => sum + count, 0),
        controlled: !!globalThis.navigator.serviceWorker.controller,
        status: document
          .querySelector("[data-offline-status]")
          ?.textContent?.trim(),
      };
    });
    assert.equal(before.controlled, false);
    assert.equal(before.cacheEntries, 0);
    await page.goto(local + "/en/my-learning/notes/");
    await page.locator("[data-pg-editor] > summary").click();
    await page
      .getByLabel("Title", { exact: true })
      .fill("Isolated synthetic note");
    await page
      .getByLabel("Note text")
      .fill("Stored locally during remote validation");
    await expect(page.locator(".pg-list")).toContainText(
      "Stored locally during remote validation",
    );
    const marker = timing();
    await context.setOffline(true);
    await page.getByLabel("Note text").fill("Edited without a network");
    await expect(page.locator(".pg-list")).toContainText(
      "Edited without a network",
    );
    rows.push({
      action: "offline-local-record",
      ...difference(marker),
      cacheBefore: before,
      privateCacheAdmission: "protected responses no-store",
    });
    await context.setOffline(false);
    await page.reload();
    await expect(page.locator(".pg-list")).toContainText(
      "Edited without a network",
    );
  } else {
    for (const path of ["/en/", "/en/search/?q=calculus"]) {
      const marker = timing();
      const response = await page.goto(local + path);
      assert.equal(response.status(), 200);
      await page.locator("h1").first().waitFor({ state: "visible" });
      assert(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <= globalThis.innerWidth + 1,
        ),
      );
      rows.push({ action: path, ...difference(marker) });
    }
  }
  assert.equal(external, 0);
  assert.equal(errors, 0);
  assert.equal(gateway.stats().errors, 0);
  passed = true;
} finally {
  if (browser) await browser.close();
  if (gateway) await gateway.close();
  console.log(
    JSON.stringify({
      mode,
      engine: selected,
      width,
      passed,
      errors,
      external,
      gateway: gateway?.stats(),
      rows,
    }),
  );
  run.finish(passed);
}
