import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import {
  createReviewServer,
  productRoot,
  gradingReviewRoot,
} from "./design-review-server.mjs";

const repetitions = Number(process.argv[2] ?? 5);
assert(Number.isInteger(repetitions) && repetitions >= 1 && repetitions <= 20);
const product = createReviewServer(productRoot);
const review = createReviewServer(gradingReviewRoot);
const startServer = (server) =>
  new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () =>
      resolve(`http://127.0.0.1:${server.address().port}`),
    );
  });
const [publicOrigin, reviewOrigin] = await Promise.all([
  startServer(product),
  startServer(review),
]);
const origins = new Set([publicOrigin, reviewOrigin]);
const browser = await chromium.launch({
  args: ["--disable-background-networking", "--disable-crashpad"],
});
const settings = [
  { name: "desktop", width: 1440, height: 900, cpu: 1, network: undefined },
  {
    name: "mobile-viewport",
    width: 390,
    height: 844,
    cpu: 1,
    network: undefined,
  },
  {
    name: "narrow-throttled",
    width: 320,
    height: 640,
    cpu: 4,
    network: {
      offline: false,
      latency: 80,
      downloadThroughput: 625000,
      uploadThroughput: 125000,
    },
  },
];
const heading = (page) =>
  page.locator("h1").first().waitFor({ state: "visible" });
const scenarios = [
  { name: "home", origin: publicOrigin, path: "/en/", ready: heading },
  {
    name: "beta-settings",
    origin: publicOrigin,
    path: "/en/settings/",
    ready: async (page) => {
      await page.locator("[data-beta-form]").waitFor();
      await page.locator("[data-beta-form]:not([inert])").waitFor();
    },
    action: async (page) => {
      const start = performance.now();
      await page.locator('[data-beta-panel] [name="participating"]').check();
      await page.locator('[data-beta-panel] [name="diagnostics"]').check();
      await page.locator('[data-beta-form] button[type="submit"]').click();
      await page
        .locator("[data-beta-state]")
        .filter({ hasText: "Diagnostics enabled" })
        .waitFor();
      const consentMs = performance.now() - start;
      const stop = performance.now();
      await page.locator("[data-beta-withdraw]").click();
      await page
        .locator("[data-beta-state]")
        .filter({ hasText: "Not participating" })
        .waitFor();
      return { consentMs, withdrawMs: performance.now() - stop };
    },
  },
  {
    name: "subjects",
    origin: publicOrigin,
    path: "/en/subjects/",
    ready: heading,
  },
  {
    name: "public-search",
    origin: publicOrigin,
    path: "/en/search/?q=calculus",
    ready: heading,
  },
  {
    name: "public-practice",
    origin: publicOrigin,
    path: "/en/practice/",
    ready: heading,
  },
  {
    name: "textbook-ja",
    origin: reviewOrigin,
    path: "/ja/courses/reader-math/textbook/?material-language=ja&material-translation=translation%3Adev22-fixture-reader-math-ja%401",
    ready: (page) =>
      page
        .getByRole("heading", { name: "数えることの基礎", exact: true })
        .waitFor(),
  },
  {
    name: "practice-ja",
    origin: reviewOrigin,
    path: "/ja/practice/?item=question%3Adev08-1&revision=1&language=ja&translation=translation%3Adev22-fixture-fraction-ja%401",
    ready: (page) =>
      page
        .locator("[data-bank-heading]")
        .filter({ hasText: "二つの分数を比べる" })
        .waitFor(),
    action: async (page) => {
      await page.getByRole("radio", { name: "2分の1" }).check();
      const start = performance.now();
      await page.locator("[data-gr-check]").click();
      await page
        .locator(
          '[data-gr-translation="translation:dev22-fixture-fraction-feedback-ja@1"]',
        )
        .waitFor();
      return { submitFeedbackMs: performance.now() - start };
    },
  },
  {
    name: "search-ja",
    origin: reviewOrigin,
    path:
      "/ja/search/?library=1&sq=" +
      encodeURIComponent("二つの分数") +
      "&s-kind=question&s-language=ja",
    ready: (page) =>
      page
        .locator("[data-library-list]")
        .getByRole("link", { name: "二つの分数を比べる" })
        .waitFor(),
  },
  {
    name: "dashboard",
    origin: reviewOrigin,
    path: "/en/my-learning/",
    ready: heading,
  },
  {
    name: "knowledge",
    origin: reviewOrigin,
    path: "/en/knowledge/?id=concept%3Aknowledge-level-9&rev=1",
    ready: (page) =>
      page
        .getByRole("heading", { name: "DEV12_SYNTHETIC Level 9", exact: true })
        .waitFor(),
  },
  {
    name: "laboratory",
    origin: reviewOrigin,
    path: "/en/laboratory/lab-quadratic/2/",
    ready: (page) => page.locator("[data-lab-run]").waitFor(),
    action: async (page) => {
      const start = performance.now();
      await page.locator("[data-lab-run]").click();
      await page
        .locator("[data-lab-status]")
        .filter({ hasText: "Observations ready" })
        .waitFor();
      return { simulationMs: performance.now() - start };
    },
  },
  {
    name: "language-switch",
    origin: reviewOrigin,
    path: "/en/settings/",
    ready: (page) => page.locator('[name="displayLocale"]').waitFor(),
    action: async (page) => {
      const start = performance.now();
      await page.locator('[name="displayLocale"]').selectOption("ja");
      await page.waitForURL("**/ja/settings/");
      await page
        .getByRole("heading", { name: "言語・地域の設定", exact: true })
        .waitFor();
      return { switchMs: performance.now() - start };
    },
  },
  {
    name: "print",
    origin: reviewOrigin,
    path: "/en/teachers/print/",
    ready: (page) => page.locator("[data-print-filters]").waitFor(),
    action: async (page) => {
      await page
        .locator("[data-print-filters] [name=discipline]")
        .selectOption("discipline:01");
      await page
        .locator("[data-print-filters] [name=unit]")
        .fill("unit:print-language-en@1");
      await page.getByRole("button", { name: "Load materials" }).click();
      await page
        .locator("[data-print-matches]")
        .getByRole("button", { name: /^Add/u })
        .first()
        .click();
      const start = performance.now();
      await page.getByRole("button", { name: "Preview document" }).click();
      await page.locator("[data-print-document]").waitFor();
      const previewMs = performance.now() - start;
      await page.emulateMedia({ media: "print" });
      const pdfStart = performance.now();
      const pdf = await page.pdf({ format: "A4" });
      assert.equal(pdf.subarray(0, 4).toString(), "%PDF");
      return {
        previewMs,
        pdfMs: performance.now() - pdfStart,
        pdfBytes: pdf.length,
      };
    },
  },
  {
    name: "offline-start",
    origin: reviewOrigin,
    path: "/en/offline/",
    ready: async (page) => {
      await heading(page);
      await page.waitForFunction(() =>
        Boolean(globalThis.navigator.serviceWorker.controller),
      );
    },
    action: async (page, context) => {
      await context.setOffline(true);
      const start = performance.now();
      await page.reload();
      await heading(page);
      await context.setOffline(false);
      return { offlineReloadMs: performance.now() - start };
    },
  },
];

const p = (samples, fraction) =>
  [...samples].sort((a, b) => a - b)[Math.ceil(samples.length * fraction) - 1];
try {
  console.log(
    JSON.stringify({
      browser: browser.version(),
      node: process.version,
      repetitions,
      settings,
      method:
        "fresh browser context per scenario; local loopback; CSS viewport and CDP throttling",
    }),
  );
  for (const setting of settings) {
    for (const scenario of scenarios) {
      const samples = [];
      for (let repeat = 0; repeat < repetitions; repeat++) {
        const context = await browser.newContext({
          viewport: { width: setting.width, height: setting.height },
          locale: "en-US",
        });
        const page = await context.newPage();
        const cdp = await context.newCDPSession(page);
        const requests = [];
        page.on("request", (request) => requests.push(request.url()));
        try {
          if (setting.cpu !== 1)
            await cdp.send("Emulation.setCPUThrottlingRate", {
              rate: setting.cpu,
            });
          if (setting.network)
            await cdp.send("Network.emulateNetworkConditions", setting.network);
          const started = performance.now();
          await page.goto(scenario.origin + scenario.path, {
            waitUntil: "load",
          });
          await scenario.ready(page);
          const readyMs = performance.now() - started;
          await page.waitForFunction(
            () =>
              performance.getEntriesByName("first-contentful-paint").length > 0,
          );
          const pageMetrics = await page.evaluate(() => ({
            fcpMs: performance.getEntriesByName("first-contentful-paint")[0]
              .startTime,
            transferBytes: performance
              .getEntriesByType("resource")
              .reduce((sum, entry) => sum + entry.transferSize, 0),
            scrollWidth: document.documentElement.scrollWidth,
          }));
          assert(
            pageMetrics.scrollWidth <= setting.width + 1,
            `${scenario.name} overflow at ${setting.width}`,
          );
          const initialRequests = requests.length;
          const action = await scenario.action?.(page, context);
          const heap = await cdp.send("Runtime.getHeapUsage");
          const external = requests.filter(
            (url) => !origins.has(new URL(url).origin),
          );
          assert.equal(
            external.length,
            0,
            `Unexpected external request from ${scenario.name}`,
          );
          samples.push({
            readyMs,
            initialRequests,
            totalRequests: requests.length,
            ...pageMetrics,
            heapBytes: heap.usedSize,
            ...action,
          });
        } finally {
          await context.close();
        }
      }
      const metrics = Object.fromEntries(
        Object.keys(samples[0]).map((key) => [
          key,
          {
            p50: p(
              samples.map((sample) => sample[key]),
              0.5,
            ),
            p95: p(
              samples.map((sample) => sample[key]),
              0.95,
            ),
            max: Math.max(...samples.map((sample) => sample[key])),
          },
        ]),
      );
      console.log(
        JSON.stringify({
          environment: setting.name,
          scenario: scenario.name,
          samples,
          metrics,
          externalRequests: 0,
        }),
      );
    }
  }
} finally {
  await browser.close();
  await Promise.all([
    new Promise((resolve) => product.close(resolve)),
    new Promise((resolve) => review.close(resolve)),
  ]);
}
