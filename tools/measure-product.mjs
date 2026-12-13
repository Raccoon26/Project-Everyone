import { mkdir, readdir, stat } from "node:fs/promises";
import { relative, resolve, sep, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { createReviewServer, productRoot } from "./design-review-server.mjs";

const evidence = fileURLToPath(
  new URL("../docs/web/evidence", import.meta.url),
);
const server = createReviewServer(productRoot);
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = "http://127.0.0.1:" + server.address().port;
const scenarios = [
  {
    name: "desktop",
    width: 1440,
    height: 1000,
    path: "/",
    colorScheme: "light",
    mobile: false,
  },
  {
    name: "tablet",
    width: 820,
    height: 1040,
    path: "/",
    colorScheme: "light",
    mobile: false,
  },
  {
    name: "mobile",
    width: 390,
    height: 920,
    path: "/",
    colorScheme: "light",
    mobile: true,
  },
  {
    name: "dark",
    width: 1440,
    height: 1000,
    path: "/",
    colorScheme: "dark",
    mobile: false,
  },
  {
    name: "subject",
    width: 1440,
    height: 1000,
    path: "/subjects/mathematics/",
    colorScheme: "light",
    mobile: false,
  },
  {
    name: "search",
    width: 1440,
    height: 1000,
    path: "/search/?q=수학",
    colorScheme: "light",
    mobile: false,
  },
];
const median = (items) =>
  Math.round([...items].sort((a, b) => a - b)[Math.floor(items.length / 2)]);
let browser;

try {
  browser = await chromium.launch();
  const screenshot = process.argv.includes("--screenshots");
  if (screenshot) await mkdir(evidence, { recursive: true });
  const files = await readdir(productRoot, {
    withFileTypes: true,
    recursive: true,
  });
  const output = await Promise.all(
    files
      .filter((entry) => entry.isFile())
      .map(async (entry) => {
        const path = resolve(entry.parentPath, entry.name);
        return {
          path: relative(productRoot, path).split(sep).join("/"),
          bytes: (await stat(path)).size,
        };
      }),
  );

  const measurements = [];
  for (const scenario of scenarios) {
    const { name, path, width, height, mobile, colorScheme } = scenario;
    const samples = [];
    let sizes = null;
    for (let index = 0; index < 5; index++) {
      const context = await browser.newContext({
        viewport: { width, height },
        colorScheme,
        isMobile: mobile,
        hasTouch: mobile,
        deviceScaleFactor: 1,
      });
      try {
        const page = await context.newPage();
        const requests = [];
        page.on("request", (request) => requests.push(request.url()));
        await page.addInitScript(() => {
          globalThis.portalLayoutShift = 0;
          new PerformanceObserver((observation) => {
            for (const entry of observation.getEntries())
              if (!entry.hadRecentInput)
                globalThis.portalLayoutShift += entry.value;
          }).observe({ type: "layout-shift", buffered: true });
        });
        await page.goto(base + path);
        await page.evaluate(() => document.fonts.ready);
        const form = page.locator("[data-catalog-form]:not([inert])");
        if (name !== "subject") await form.waitFor({ state: "visible" });
        await page.evaluate(
          () =>
            new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(resolve)),
            ),
        );
        const timings = await page.evaluate(() => {
          const nav = performance.getEntriesByType("navigation")[0];
          const fcp = performance.getEntriesByName("first-contentful-paint")[0];
          const inlineJs = [...document.scripts]
            .filter((script) => !script.src)
            .reduce(
              (size, script) =>
                size +
                new TextEncoder().encode(script.textContent ?? "").length,
              0,
            );
          return {
            load: nav.loadEventEnd,
            fcp: fcp?.startTime ?? null,
            shift: globalThis.portalLayoutShift,
            inlineJs,
          };
        });
        const initialRequests = requests.length;
        if (index === 0) {
          sizes = {
            html: 0,
            css: 0,
            js: 0,
            inlineJs: timings.inlineJs,
            requests: initialRequests,
            external: 0,
          };
          for (const raw of new Set(requests)) {
            const url = new URL(raw);
            if (url.origin !== base) {
              sizes.external++;
              continue;
            }
            const pathname = decodeURIComponent(url.pathname).slice(1);
            const file =
              pathname === "" || pathname.endsWith("/")
                ? pathname + "index.html"
                : pathname;
            const asset = output.find((entry) => entry.path === file);
            const type = extname(file).slice(1);
            if (asset && Object.hasOwn(sizes, type)) sizes[type] += asset.bytes;
          }
          if (screenshot)
            await page.screenshot({
              path: resolve(evidence, name + ".png"),
              fullPage: true,
            });
        }
        const interaction =
          name === "subject"
            ? null
            : await page.evaluate((search) => {
                const form = document.querySelector("[data-catalog-form]");
                const field = search
                  ? form.elements.namedItem("q")
                  : form.elements.namedItem("subject");
                field.value = search ? "日本語" : "mathematics";
                const start = performance.now();
                form.dispatchEvent(
                  new Event("submit", { bubbles: true, cancelable: true }),
                );
                const status = document.querySelector(
                  "[data-catalog-status]",
                ).textContent;
                if (!status.includes(search ? "2건" : "3건"))
                  throw new Error("Unexpected interaction result: " + status);
                return new Promise((resolve) =>
                  requestAnimationFrame(() =>
                    requestAnimationFrame(() =>
                      resolve(performance.now() - start),
                    ),
                  ),
                );
              }, name === "search");
        samples.push({
          ...timings,
          interaction,
          extraRequests: requests.length - initialRequests,
        });
      } finally {
        await context.close();
      }
    }
    const fcp = samples
      .map((sample) => sample.fcp)
      .filter((entry) => entry !== null);
    const interactions = samples
      .map((sample) => sample.interaction)
      .filter((entry) => entry !== null);
    measurements.push({
      name,
      width,
      height,
      ...sizes,
      loadMs: median(samples.map((sample) => sample.load)),
      fcpMs: fcp.length === samples.length ? median(fcp) : null,
      interactionMs: interactions.length ? median(interactions) : null,
      maxShift: Math.max(...samples.map((sample) => sample.shift)),
      maxActionRequests: Math.max(
        ...samples.map((sample) => sample.extraRequests),
      ),
    });
  }
  console.log(
    JSON.stringify(
      {
        platform: process.platform,
        node: process.version,
        chromium: browser.version(),
        build: {
          pages: output.filter(({ path }) => path.endsWith(".html")).length,
          files: output.length,
          bytes: output.reduce((sum, item) => sum + item.bytes, 0),
        },
        samples: 5,
        measurements,
      },
      null,
      2,
    ),
  );
} finally {
  await browser?.close();
  server.close();
}
