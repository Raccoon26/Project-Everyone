import { readFile, realpath } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { chromium } from "@playwright/test";
import {
  createReviewServer,
  gradingReviewRoot,
} from "./design-review-server.mjs";

const repo = await realpath(resolve(import.meta.dirname, ".."));
const report = await realpath(
  resolve(process.argv[2] ?? "test-results/search-scale/results.jsonl"),
);
if (!report.startsWith(repo + sep))
  throw new Error("Search data must stay within the repository");
const restricted = process.argv.includes("--limited");
const samples = (await readFile(report, "utf8"))
  .split(/\r?\n/u)
  .filter((line) => line.startsWith("{"))
  .map((line) => JSON.parse(line))
  .filter((row) => row.root);
if (!samples.length) throw new Error("No measured indexes");
const inputs = [];
for (const sample of samples) {
  const root = await realpath(sample.root);
  if (!root.startsWith(repo + sep))
    throw new Error("Search files must stay inside the repository");
  inputs.push({ ...sample, root });
}
let current;
const server = createReviewServer(gradingReviewRoot);
const original = server.listeners("request")[0];
server.removeListener("request", original);
server.on("request", async (req, res) => {
  const path = new URL(req.url, "http://127.0.0.1").pathname;
  const match = /^\/search-data\/(catalog|[a-f0-9]{64})\.json$/u.exec(path);
  if (!current || !match) {
    original(req, res);
    return;
  }
  try {
    const body = await readFile(
      join(current, "search-data", match[1] + ".json"),
    );
    res
      .writeHead(200, {
        "Content-Type": "application/json",
        "Content-Length": body.length,
        "Cache-Control":
          match[1] === "catalog"
            ? "no-cache"
            : "public, max-age=31536000, immutable",
      })
      .end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((ok, fail) => {
  server.once("error", fail);
  server.listen(0, "127.0.0.1", ok);
});
const origin = "http://127.0.0.1:" + server.address().port;
const browser = await chromium.launch({
  args: ["--disable-background-networking", "--disable-crashpad"],
});
const duration = (start) => Math.round((performance.now() - start) * 10) / 10;
const p = (values, fraction) =>
  values.sort((a, b) => a - b)[Math.floor((values.length - 1) * fraction)];
const view = restricted
  ? { width: 320, height: 640 }
  : { width: 1280, height: 900 };
const resources = (page) =>
  page.evaluate(() =>
    performance.getEntriesByType("resource").map((entry) => ({
      path: new URL(entry.name).pathname,
      body: entry.encodedBodySize,
      sent: entry.transferSize,
      duration: entry.duration,
    })),
  );
const ready = (page) =>
  page.waitForFunction(() => {
    const status = document.querySelector("[data-library-status]");
    return (
      status?.textContent?.startsWith("Matching materials") &&
      document
        .querySelector("[data-library-results]")
        ?.getAttribute("aria-busy") === "false"
    );
  });

try {
  console.log(
    JSON.stringify({
      browser: browser.version(),
      viewport: view,
      cpuThrottle: restricted ? 4 : 1,
      mode: "local loopback",
      cacheBudgetPerModeBytes: 4194304,
    }),
  );
  for (const { root, count } of inputs) {
    current = root;
    const context = await browser.newContext({ viewport: view });
    const page = await context.newPage();
    const devtools = await context.newCDPSession(page);
    if (restricted)
      await devtools.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    let heap = 0;
    const sampleHeap = async () => {
      const value = await devtools
        .send("Runtime.getHeapUsage")
        .catch(() => undefined);
      if (value) heap = Math.max(heap, value.usedSize);
    };
    const timer = globalThis.setInterval(() => void sampleHeap(), 250);
    try {
      const url =
        origin +
        "/en/search/?library=1&sq=chronology&s-kind=question&s-language=en&s-discipline=discipline%3A01";
      let start = performance.now();
      await page.goto(url);
      await ready(page);
      const first = duration(start);
      const index = (await resources(page)).filter((asset) =>
        asset.path.startsWith("/search-data/"),
      );
      start = performance.now();
      await page.reload();
      await ready(page);
      const warmReload = duration(start);
      const box = page.locator("[data-library] input[name=sq]");
      const queries = [];
      const terms = [
        "narrative",
        "evidence",
        "curriculum",
        "mathematics",
        "chronology",
        "study",
        "narrative",
        "chronology",
      ];
      for (let index = 0; index < 100; index++) {
        const term = terms[index % terms.length];
        start = performance.now();
        await box.fill(term);
        await box.press("Enter");
        await page.waitForURL((url) => url.searchParams.get("sq") === term);
        await ready(page);
        queries.push(duration(start));
      }
      let pageMs;
      const next = page.locator("[data-library-next]");
      if (await next.isVisible()) {
        start = performance.now();
        await next.click();
        await page.waitForURL((url) => url.searchParams.get("sp") === "2");
        await ready(page);
        pageMs = duration(start);
        await box.press("Enter");
        await ready(page);
      }
      await page.locator("[data-library] details summary").click();
      start = performance.now();
      await page.locator("[data-library] [name=s-type]").selectOption("choice");
      await page.waitForFunction(
        () =>
          document
            .querySelector("[data-library-results]")
            ?.getAttribute("aria-busy") === "false",
      );
      const filterMs = duration(start);
      await sampleHeap();
      console.log(
        JSON.stringify({
          count,
          first,
          warmReload,
          p50: p(queries, 0.5),
          p95: p(queries, 0.95),
          p99: p(queries, 0.99),
          querySamples: queries.length,
          filterMs,
          pageMs,
          indexRequests: index.length,
          initialBytes: index.reduce((sum, a) => sum + a.body, 0),
          initialTransfer: index.reduce((sum, a) => sum + a.sent, 0),
          heap,
        }),
      );
    } finally {
      globalThis.clearInterval(timer);
      await context.close();
    }
  }
  current = undefined;
  if (!restricted) {
    const context = await browser.newContext({ viewport: view });
    const page = await context.newPage();
    try {
      for (const sample of ["cold", "warm"]) {
        const start = performance.now();
        await page.goto(origin + "/en/practice/");
        await page
          .getByRole("button", { name: "Start practice" })
          .isEnabled({ timeout: 10000 });
        await page.waitForFunction(
          () =>
            document.querySelector("[data-bank-form] button[type=submit]")
              ?.disabled === false &&
            !document.querySelector("[data-bank-form]")?.hidden,
        );
        const assets = (await resources(page)).filter((row) =>
          row.path.startsWith("/question-bank/"),
        );
        console.log(
          JSON.stringify({ practice: sample, ready: duration(start), assets }),
        );
      }
      await page.goto(origin + "/en/offline/");
      await page.waitForFunction(() =>
        Boolean(globalThis.navigator.serviceWorker.controller),
      );
      const offline = await (
        await page.request.get(origin + "/offline-catalog.json")
      ).json();
      const pack = offline.packs.find((row) => row.path === "/en/practice/");
      const item = page.locator(`[data-pack-id="${pack.id}"]`);
      await item.getByRole("button", { name: "Download", exact: true }).click();
      await item
        .getByRole("link", { name: "Open saved material" })
        .waitFor({ timeout: 45000 });
      await context.setOffline(true);
      const start = performance.now();
      await page.goto(
        origin + "/en/search/?library=1&scope=saved&sq=two+fractions",
      );
      await page
        .locator("[data-library-list]")
        .getByRole("link", { name: "Two fractions", exact: true })
        .waitFor();
      console.log(
        JSON.stringify({
          offlineSearchMs: duration(start),
          packId: pack.id,
          packBytes: pack.bytes,
        }),
      );
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
  server.close();
}
