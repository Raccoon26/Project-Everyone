import { stat, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { extname, resolve } from "node:path";
import { chromium } from "@playwright/test";

import {
  createReviewServer,
  reviewRoot as root,
} from "./design-review-server.mjs";

const evidence = fileURLToPath(
  new URL("../docs/design-system/evidence/", import.meta.url),
);
const server = createReviewServer();
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = "http://127.0.0.1:" + server.address().port;
let browser;

const variants = [
  {
    name: "desktop",
    width: 1440,
    height: 1000,
    colorScheme: "light",
    mobile: false,
  },
  {
    name: "tablet",
    width: 820,
    height: 1040,
    colorScheme: "light",
    mobile: false,
  },
  {
    name: "mobile",
    width: 390,
    height: 920,
    colorScheme: "light",
    mobile: true,
  },
  {
    name: "dark",
    width: 1440,
    height: 1000,
    colorScheme: "dark",
    mobile: false,
  },
];
const median = (items) =>
  [...items].sort((a, b) => a - b)[Math.floor(items.length / 2)];
const scenarios = [
  ...variants.map((variant) => ({
    ...variant,
    route: "/design-system/layouts/portal/",
  })),
  { ...variants[2], name: "mobile-gallery", route: "/design-system/" },
];

try {
  browser = await chromium.launch();
  if (process.argv.includes("--screenshots"))
    await mkdir(evidence, { recursive: true });
  const results = [];
  for (const { name, width, height, colorScheme, mobile, route } of scenarios) {
    const samples = [];
    let files = {};
    for (let sample = 0; sample < 5; sample++) {
      const context = await browser.newContext({
        viewport: { width, height },
        colorScheme,
        isMobile: mobile,
        hasTouch: mobile,
        deviceScaleFactor: 1,
      });
      const page = await context.newPage();
      const requested = [];
      page.on("request", (request) => requested.push(request.url()));
      await page.addInitScript(() => {
        globalThis.reviewLayoutShift = 0;
        new PerformanceObserver((entries) => {
          for (const entry of entries.getEntries())
            if (!entry.hadRecentInput)
              globalThis.reviewLayoutShift += entry.value;
        }).observe({ type: "layout-shift", buffered: true });
      });
      await page.goto(base + route);
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          ),
      );
      const timings = await page.evaluate(() => {
        const navigation = performance.getEntriesByType("navigation")[0];
        const contentfulPaint = performance.getEntriesByName(
          "first-contentful-paint",
        )[0];
        return {
          loaded: navigation.loadEventEnd,
          firstContentfulPaint: contentfulPaint?.startTime ?? null,
          layoutShift: globalThis.reviewLayoutShift,
        };
      });
      const interaction = await page.evaluate(async () => {
        const select = document.querySelector("[data-theme-picker]");
        const start = performance.now();
        select.value = "contrast";
        select.dispatchEvent(new Event("change", { bubbles: true }));
        await new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        );
        if (document.documentElement.dataset.theme !== "contrast")
          throw new Error("Theme did not update");
        return performance.now() - start;
      });
      samples.push({ ...timings, interaction, requests: requested.length });
      if (sample === 0) {
        const inlineJsBytes = await page.evaluate(() =>
          [...document.scripts]
            .filter((script) => !script.src)
            .reduce(
              (sum, script) =>
                sum + new TextEncoder().encode(script.textContent).length,
              0,
            ),
        );
        const kb = {
          inlineJsBytes,
          htmlBytes: 0,
          cssBytes: 0,
          jsBytes: 0,
          externalRequests: 0,
        };
        for (const raw of new Set(requested)) {
          const url = new URL(raw);
          if (url.origin !== base) {
            kb.externalRequests += 1;
            continue;
          }
          const path = resolve(
            root,
            "." +
              url.pathname +
              (url.pathname.endsWith("/") ? "index.html" : ""),
          );
          const bucket = {
            ".html": "htmlBytes",
            ".css": "cssBytes",
            ".js": "jsBytes",
          }[extname(path)];
          if (bucket) kb[bucket] += (await stat(path)).size;
        }
        files = kb;
        if (
          process.argv.includes("--screenshots") &&
          name !== "mobile-gallery"
        ) {
          await page.evaluate(() =>
            localStorage.removeItem("project-everyone.theme"),
          );
          await page.reload();
          await page.evaluate(() => document.fonts.ready);
          await page.screenshot({
            path: resolve(evidence, name + ".png"),
            fullPage: true,
          });
        }
      }
      await context.close();
    }
    const fcp = samples
      .map((entry) => entry.firstContentfulPaint)
      .filter((time) => time !== null);
    results.push({
      name,
      width,
      height,
      ...files,
      requests: median(samples.map((entry) => entry.requests)),
      loadMs: Math.round(median(samples.map((entry) => entry.loaded))),
      firstContentfulPaintMs:
        fcp.length === samples.length ? Math.round(median(fcp)) : null,
      themeToFrameMs: Math.round(
        median(samples.map((entry) => entry.interaction)),
      ),
      maxLayoutShift: Math.max(...samples.map((entry) => entry.layoutShift)),
    });
  }
  console.log(
    JSON.stringify(
      {
        platform: process.platform,
        node: process.version,
        chromium: browser.version(),
        samples: 5,
        results,
      },
      null,
      2,
    ),
  );
} finally {
  await browser?.close();
  server.close();
}
