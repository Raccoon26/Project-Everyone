import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium, firefox, webkit } from "@playwright/test";
import { isolatedPlan } from "./prepare-isolated-validation.ts";
import { reserveRemoteRun } from "./isolation-budget.ts";

const origin = process.env.PE_ISOLATED_ORIGIN ?? "";
const url = new URL(origin);
assert(
  url.origin === origin &&
    url.protocol === "https:" &&
    url.hostname.startsWith(isolatedPlan.worker + ".") &&
    /^[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/u.test(url.hostname),
);
const credentials = JSON.parse(
  await readFile(
    new URL("../.git/dev26-runtime/isolated-credentials.json", import.meta.url),
    "utf8",
  ),
);
assert(credentials.expires > Date.now());
const packed = process.argv.includes("--packed");
const selected = process.env.PE_ISOLATED_ENGINE ?? "chromium";
const width = Number(process.env.PE_ISOLATED_WIDTH ?? 390);
const repetitions = Number(process.env.PE_ISOLATED_REPETITIONS ?? 1);
assert(
  ["chromium", "firefox", "webkit"].includes(selected) &&
    [320, 390, 1920].includes(width) &&
    Number.isSafeInteger(repetitions) &&
    repetitions >= 1 &&
    repetitions <= 5,
);
let requests = 0,
  external = 0,
  errors = 0;
const budget = await reserveRemoteRun(
  fileURLToPath(
    new URL("../.git/dev26-runtime/remote-budget.json", import.meta.url),
  ),
  origin,
  Number(process.env.PE_ISOLATED_CLIENT_LIMIT ?? (packed ? 100 : 150)),
);
const rows = [];

try {
  for (const [engine, type] of Object.entries({
    chromium,
    firefox,
    webkit,
  }).filter(([name]) => name === selected)) {
    const browser = await type.launch();
    try {
      const widths = [width];
      for (const width of widths) {
        const context = await browser.newContext({
          viewport: { width, height: width === 1920 ? 900 : 720 },
          serviceWorkers: "block",
          httpCredentials: {
            username: "review",
            password: credentials.password,
          },
          extraHTTPHeaders: { Authorization: credentials.authorization },
        });
        try {
          await context.route("**/*", async (route) => {
            if (new URL(route.request().url()).origin !== origin) {
              external++;
              await route.abort();
              return;
            }
            if (++requests > budget) {
              await route.abort();
              return;
            }
            await route.continue();
          });
          const page = await context.newPage();
          page.on("response", (r) => {
            if (r.status() >= 400 && !r.url().includes("/api/account/"))
              errors++;
          });
          if (engine === "chromium" && width === 320) {
            const cdp = await context.newCDPSession(page);
            await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
            await cdp.send("Network.emulateNetworkConditions", {
              offline: false,
              latency: 80,
              downloadThroughput: 625000,
              uploadThroughput: 125000,
            });
          }
          if (packed) {
            for (let i = 0; i < repetitions; i++) {
              const initial = requests,
                start = performance.now();
              await page.goto(
                origin +
                  "/en/search/?library=1&sq=two+fractions&s-kind=question",
              );
              const link = page
                .locator("[data-library-list]")
                .getByRole("link", { name: "Two fractions", exact: true });
              await link.waitFor({ timeout: 30000 });
              const searchMs = performance.now() - start,
                searchRequests = requests - initial;
              const searchBytes = await page.evaluate(() =>
                performance
                  .getEntriesByType("resource")
                  .reduce((sum, r) => sum + r.encodedBodySize, 0),
              );
              const detailStart = performance.now(),
                before = requests;
              await link.click();
              await page
                .locator("[data-bank-heading]")
                .filter({ hasText: "Two fractions" })
                .waitFor();
              await page.getByRole("radio", { name: "One third" }).check();
              const detailMs = performance.now() - detailStart,
                detailRequests = requests - before;
              const detailBytes = await page.evaluate(() =>
                performance
                  .getEntriesByType("resource")
                  .reduce((sum, r) => sum + r.encodedBodySize, 0),
              );
              const answerStart = performance.now();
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
              rows.push({
                engine,
                width,
                mode: "packed",
                searchMs,
                searchRequests,
                searchBytes,
                detailMs,
                detailRequests,
                detailBytes,
                answerMs: performance.now() - answerStart,
              });
            }
          } else {
            const paths =
              engine === "chromium"
                ? [
                    "/en/",
                    "/en/subjects/",
                    "/en/learn/",
                    "/en/practice/",
                    "/en/search/?q=calculus",
                    "/en/my-learning/",
                    "/en/laboratory/",
                    "/en/teachers/print/",
                    "/en/settings/",
                    "/en/offline/",
                  ]
                : [
                    "/en/",
                    "/en/search/?q=calculus",
                    "/en/practice/",
                    "/en/offline/",
                  ];
            for (const path of paths) {
              const initial = requests,
                start = performance.now();
              const result = await page.goto(origin + path);
              assert.equal(result.status(), 200);
              await page.locator("h1").first().waitFor({ state: "visible" });
              assert(
                await page.evaluate(
                  () =>
                    document.documentElement.scrollWidth <=
                    globalThis.innerWidth + 1,
                ),
              );
              const readyMs = performance.now() - start;
              const paints = await page.evaluate(() => ({
                firstPaint:
                  performance.getEntriesByName("first-contentful-paint")[0]
                    ?.startTime ?? null,
                bytes: performance
                  .getEntriesByType("resource")
                  .reduce((sum, r) => sum + r.encodedBodySize, 0),
              }));
              rows.push({
                engine,
                width,
                path,
                readyMs,
                requests: requests - initial,
                ...paints,
              });
              if (requests > budget) throw Error("Request budget exceeded");
            }
          }
        } finally {
          await context.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  console.log(
    JSON.stringify({
      mode: packed ? "remote-packed" : "remote-product",
      requests,
      external,
      errors,
      rows,
    }),
  );
}
assert(requests <= budget && external === 0 && errors === 0);
