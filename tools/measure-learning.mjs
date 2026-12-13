import { mkdir, readdir, stat } from "node:fs/promises";
import { cpus, release, totalmem } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import {
  createReviewServer,
  learningReviewRoot,
  productRoot,
} from "./design-review-server.mjs";

const server = createReviewServer(learningReviewRoot);
const origin = await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () =>
    resolve("http://127.0.0.1:" + server.address().port),
  );
});
const browser = await chromium.launch();
const math = "/en/courses/reader-math/units/counting/";
const proof = "/en/courses/reader-proof/units/finite-correspondence/";
const extensive = "/en/courses/reader-new-field/units/classifying/";

async function sizes(root) {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const totals = {
    files: 0,
    bytes: 0,
    html: 0,
    htmlBytes: 0,
    cssBytes: 0,
    jsBytes: 0,
  };
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const bytes = (await stat(join(entry.parentPath, entry.name))).size;
    totals.files++;
    totals.bytes += bytes;
    if (entry.name.endsWith(".html")) {
      totals.html++;
      totals.htmlBytes += bytes;
    }
    if (entry.name.endsWith(".css")) totals.cssBytes += bytes;
    if (entry.name.endsWith(".js")) totals.jsBytes += bytes;
  }
  return totals;
}

try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    locale: "en-US",
  });
  await context.addInitScript(() => {
    globalThis.studyLayoutShift = 0;
    let start;
    let last;
    let value = 0;
    new PerformanceObserver((list) => {
      for (const item of list.getEntries()) {
        if (item.hadRecentInput) continue;
        if (
          start === undefined ||
          item.startTime - start >= 5000 ||
          item.startTime - last >= 1000
        ) {
          value = 0;
          start = item.startTime;
        }
        value += item.value;
        last = item.startTime;
        globalThis.studyLayoutShift = Math.max(
          value,
          globalThis.studyLayoutShift,
        );
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
  const page = await context.newPage();
  let requests = [];
  page.on("request", (entry) => requests.push(entry.resourceType()));

  async function metrics(path) {
    requests = [];
    const response = await page.goto(origin + path);
    if (!response?.ok()) throw new Error("Missing measured page " + path);
    await page.waitForFunction(
      () => performance.getEntriesByName("first-contentful-paint").length > 0,
    );
    const runtime = await page.evaluate(() => ({
      firstPaintMs: performance.getEntriesByName("first-contentful-paint")[0]
        .startTime,
      layoutShift: globalThis.studyLayoutShift,
      readShards: Number(
        document.querySelector("[data-reading]").dataset.readerShards,
      ),
      visibleSubheadings: document.querySelectorAll("[data-reading] h3").length,
    }));
    const browserSession = await context.newCDPSession(page);
    await browserSession.send("Performance.enable");
    const heap = (
      await browserSession.send("Performance.getMetrics")
    ).metrics.find(({ name }) => name === "JSHeapUsedSize");
    await browserSession.detach();
    return {
      htmlBytes: (await response.body()).length,
      requests: [...requests],
      browserJsHeapBytes: heap?.value,
      ...runtime,
    };
  }

  const normal = await metrics(math);
  const elapsed = async (action) => {
    const start = performance.now();
    await action();
    return Number((performance.now() - start).toFixed(2));
  };
  const startNavigationMs = await elapsed(async () => {
    await page.getByRole("link", { name: /Previous lesson/ }).click();
    await page
      .getByRole("heading", { level: 1, name: "Section 1 · Rows" })
      .waitFor();
  });
  await page.goto(origin + math);
  const level = page.locator("[data-reader-level]");
  const levelSwitchMs = await elapsed(async () => {
    await level.selectOption("expert");
    await page
      .getByRole("heading", { name: "A one-to-one assignment" })
      .waitFor();
  });
  await level.selectOption("standard");
  await page.locator("[data-reader-support]").selectOption("ko");
  const parallelMs = await elapsed(async () => {
    await page.locator("[data-reader-parallel-toggle]").check();
    await page
      .locator("#explanation-count-standard-2 [lang=ko][data-reader-variant]")
      .waitFor();
  });
  const long = await metrics(extensive);
  const production = await sizes(productRoot);
  const review = await sizes(learningReviewRoot);
  console.log(
    JSON.stringify(
      {
        environment: {
          node: process.version,
          platform: process.platform,
          kernel: release(),
          cpu: cpus()[0].model,
          memoryBytes: totalmem(),
          chromium: browser.version(),
        },
        production,
        review,
        normal,
        long,
        startNavigationMs,
        levelSwitchMs,
        parallelMs,
      },
      null,
      2,
    ),
  );

  if (process.argv.includes("--evidence")) {
    const directory = new URL("../docs/learning/evidence/", import.meta.url);
    await mkdir(directory, { recursive: true });
    await context.close();
    for (const [name, route, width, height] of [
      ["desktop", math, 1280, 1130],
      ["tablet", math, 820, 1050],
      ["mobile", math, 390, 1050],
      ["professional", proof, 1180, 1010],
      ["dark", math, 1180, 1010],
      ["parallel", math, 1180, 790],
      ["rtl", "/ar/courses/reader-math/units/counting/", 390, 890],
      [
        "unavailable",
        "/en/courses/reader-region/units/reading-dates/",
        1120,
        1000,
      ],
    ]) {
      const example = await browser.newPage({
        viewport: { width, height },
        locale: "en-US",
      });
      await example.goto(origin + route);
      await example.locator("[data-reader-tools]").waitFor();
      if (name === "dark") {
        await example.locator("[data-theme-picker]").selectOption("dark");
        await example.evaluate(() => globalThis.scrollTo(0, 0));
      }
      if (name === "parallel") {
        await example.locator("[data-reader-support]").selectOption("ko");
        await example.locator("[data-reader-parallel-toggle]").check();
        await example
          .locator("#explanation-count-standard-2")
          .evaluate((item) => item.scrollIntoView());
      }
      if (name === "rtl") {
        await example
          .locator("#explanation-count-standard-2")
          .evaluate((item) => item.scrollIntoView());
      }
      await example.screenshot({
        path: fileURLToPath(new URL(name + ".png", directory)),
        animations: "disabled",
      });
      await example.close();
    }
  }
} finally {
  await browser.close();
  server.close();
}
