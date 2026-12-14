import { mkdir, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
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
    resolve(`http://127.0.0.1:${server.address().port}`),
  );
});
const browser = await chromium.launch();
const mediaRoute = (id, locale = "en") =>
  `/${locale}/courses/reader-media/units/dev06-${id}/`;
const textRoute = "/en/courses/reader-history/units/archives/";

async function sizes(root) {
  const totals = { files: 0, bytes: 0, html: 0, css: 0, js: 0 };
  for (const file of await readdir(root, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!file.isFile()) continue;
    const { size } = await stat(join(file.parentPath, file.name));
    totals.files++;
    totals.bytes += size;
    for (const type of ["html", "css", "js"])
      if (file.name.endsWith("." + type)) totals[type] += size;
  }
  return totals;
}

async function measure(name, path, slow = false) {
  const context = await browser.newContext({
    viewport: { width: slow ? 320 : 390, height: 850 },
  });
  await context.addInitScript(() => {
    globalThis.shift = 0;
    let sum = 0,
      first = 0,
      last = 0;
    new PerformanceObserver((entries) => {
      for (const entry of entries.getEntries()) {
        if (entry.hadRecentInput) continue;
        if (entry.startTime - last >= 1000 || entry.startTime - first >= 5000) {
          sum = 0;
          first = entry.startTime;
        }
        sum += entry.value;
        last = entry.startTime;
        globalThis.shift = Math.max(globalThis.shift, sum);
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
  try {
    const page = await context.newPage();
    const devtools = await context.newCDPSession(page);
    if (slow) {
      await devtools.send("Network.enable");
      await devtools.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: 150,
        downloadThroughput: 200_000,
        uploadThroughput: 100_000,
      });
    }
    const requests = [];
    page.on("request", (request) => requests.push(request.url()));
    const response = await page.goto(origin + path);
    if (!response?.ok()) throw new Error("Missing measurement page " + path);
    await page.waitForFunction(
      () => performance.getEntriesByName("first-contentful-paint").length > 0,
    );
    const initialRequests = requests.length;
    const visual = await page.evaluate(async () => {
      const image = document.querySelector(".lr-media img");
      const math = document.querySelector("math");
      const chart = document.querySelector("[data-media-kind=chart] svg");
      const presentMs = (element) => {
        if (!element) return null;
        element.getBoundingClientRect();
        return performance.now();
      };
      const mathPresentMs = presentMs(math);
      const chartPresentMs = presentMs(chart);
      if (image) {
        image.scrollIntoView();
        await image.decode();
      }
      return {
        fcpMs: performance.getEntriesByName("first-contentful-paint")[0]
          .startTime,
        layoutShift: globalThis.shift,
        mathPresentMs,
        chartPresentMs,
        imageDecodedMs: image ? performance.now() : null,
        mathBytes: [...document.querySelectorAll("math")].reduce(
          (sum, node) => sum + new TextEncoder().encode(node.outerHTML).length,
          0,
        ),
      };
    });
    let audioStartMs = null;
    if (await page.locator("audio").count()) {
      await page.evaluate(() => {
        const audio = document.querySelector("audio");
        const start = document.createElement("button");
        start.textContent = "Measure audio start";
        start.onclick = () => {
          globalThis.audioStart = performance.now();
          audio.addEventListener(
            "playing",
            () => {
              globalThis.audioReady = performance.now();
            },
            { once: true },
          );
          void audio.play();
        };
        document.body.prepend(start);
      });
      await page.getByRole("button", { name: "Measure audio start" }).click();
      await page.waitForFunction(() => globalThis.audioReady !== undefined);
      audioStartMs = await page.evaluate(
        () => globalThis.audioReady - globalThis.audioStart,
      );
    }
    const resourceBytes = await page.evaluate(() => {
      const totals = { css: 0, js: 0, image: 0, audio: 0 };
      for (const resource of performance.getEntriesByType("resource")) {
        const path = new URL(resource.name).pathname;
        const type = path.endsWith(".css")
          ? "css"
          : path.endsWith(".js")
            ? "js"
            : path.endsWith(".wav")
              ? "audio"
              : path.endsWith(".png")
                ? "image"
                : undefined;
        if (type) totals[type] += resource.encodedBodySize;
      }
      return totals;
    });
    const heap = await devtools.send("Runtime.getHeapUsage");
    return {
      name,
      path,
      slow,
      htmlBytes: (await response.body()).length,
      initialRequests,
      requests: requests.length,
      externalRequests: requests.filter((url) => !url.startsWith(origin + "/"))
        .length,
      resourceBytes,
      audioStartMs,
      jsHeapBytes: heap.usedSize,
      ...visual,
    };
  } finally {
    await context.close();
  }
}

try {
  const cases = [
    ["Text lesson", textRoute, false],
    ["Advanced mathematics", mediaRoute(1), false],
    ["Science media", mediaRoute(3), false],
    ["Language audio", mediaRoute(10), false],
    ["Long mixed-media lesson", mediaRoute(23), false],
    ["Small viewport and slow network", mediaRoute(23), true],
  ];
  const results = [];
  for (const args of cases) results.push(await measure(...args));
  console.log(
    JSON.stringify(
      {
        node: process.version,
        chromium: browser.version(),
        product: await sizes(productRoot),
        review: await sizes(learningReviewRoot),
        results,
      },
      null,
      2,
    ),
  );

  if (process.argv.includes("--evidence")) {
    const directory = new URL("../docs/media/evidence/", import.meta.url);
    await mkdir(directory, { recursive: true });
    const screenshots = [
      ["elementary", mediaRoute("elementary"), 820, "[data-media-kind=image]"],
      ["advanced", mediaRoute(1), 1180, ".lr-formula"],
      ["science", mediaRoute(3), 1180, 'figure[data-media-kind="chart"]'],
      ["pronunciation", mediaRoute(10, "ja"), 820, "ruby"],
      ["audio", mediaRoute(10), 820, "audio"],
      ["map-timeline", mediaRoute(6), 1180, 'figure[data-media-kind="map"]'],
      ["mobile", mediaRoute(1), 390, ".lr-formula"],
      ["dark", mediaRoute(1), 820, ".lr-formula"],
      ["rtl", mediaRoute(6, "ar"), 390, 'figure[data-media-kind="map"]'],
      [
        "unavailable",
        "/en/courses/reader-math/units/counting/",
        820,
        'figure[data-media-kind="image"]',
      ],
    ];
    for (const [name, path, width, selector] of screenshots) {
      const page = await browser.newPage({
        viewport: { width, height: 820 },
        deviceScaleFactor: 1,
      });
      try {
        await page.goto(origin + path);
        if (name === "dark")
          await page.locator("[data-theme-picker]").selectOption("dark");
        const subject = page.locator(selector).first();
        await subject.scrollIntoViewIfNeeded();
        await page.screenshot({
          path: new URL(name + ".png", directory).pathname,
          animations: "disabled",
        });
      } finally {
        await page.close();
      }
    }
  }
} finally {
  await browser.close();
  server.close();
}
