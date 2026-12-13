import { readFile, readdir, stat, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { join, relative } from "node:path";
import { chromium } from "@playwright/test";
import {
  createReviewServer,
  localePreviewRoot,
  productRoot,
} from "./design-review-server.mjs";

const server = createReviewServer(localePreviewRoot);
const product = createReviewServer(productRoot);
function start(server) {
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve("http://127.0.0.1:" + server.address().port),
    ),
  );
}
const [preview, production] = await Promise.all([
  start(server),
  start(product),
]);
const browser = await chromium.launch();
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 820 },
    locale: "ko-KR",
  });
  await context.addInitScript(() => {
    globalThis.portalShift = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries())
        if (!entry.hadRecentInput) globalThis.portalShift += entry.value;
    }).observe({ type: "layout-shift", buffered: true });
  });
  await context.route("**/api/locale-bootstrap", (route) =>
    route.fulfill({ json: { country: "JP" } }),
  );
  const page = await context.newPage();
  const requests = [];
  page.on("request", (request) => requests.push(request.resourceType()));
  const entered = performance.now();
  await page.goto(preview);
  await page.waitForURL("**/ja/");
  await page.waitForLoadState("load");
  const firstLocaleMs = performance.now() - entered;
  await page.waitForFunction(
    () => performance.getEntriesByName("first-contentful-paint").length > 0,
  );
  const firstRequests = [...requests];
  const firstPaint = await page.evaluate(() => ({
    fcpMs: performance.getEntriesByName("first-contentful-paint")[0]?.startTime,
    cls: globalThis.portalShift,
  }));
  await page.locator(".portal-language-menu summary").click();
  requests.length = 0;
  const switching = performance.now();
  await page.locator('[data-language-choice="en"]').click();
  await page.waitForURL("**/en/");
  await page.waitForLoadState("load");
  const switchMs = performance.now() - switching;
  const switchRequests = [...requests];
  const productionRequests = [];
  const productPage = await browser.newPage({ locale: "en-US" });
  productPage.on("request", (request) =>
    productionRequests.push(request.resourceType()),
  );
  await productPage.goto(production + "/en/");
  await productPage.waitForLoadState("load");
  const firstProductionRequests = [...productionRequests];
  const entries = (
    await readdir(productRoot, { recursive: true, withFileTypes: true })
  ).filter((item) => item.isFile());
  const fileSizes = await Promise.all(
    entries.map(async (entry) => {
      const path = join(entry.parentPath, entry.name);
      return {
        path,
        name: relative(productRoot, path).replaceAll("\\", "/"),
        bytes: (await stat(path)).size,
      };
    }),
  );
  const bytes = fileSizes.reduce((sum, item) => sum + item.bytes, 0);
  const html = {};
  for (const item of fileSizes.filter(({ name }) => name.endsWith(".html"))) {
    const prefix = item.name.startsWith("en/")
      ? "en"
      : item.name.startsWith("ko/")
        ? "ko"
        : "legacy";
    html[prefix] = (html[prefix] ?? 0) + 1;
  }
  const assets = fileSizes.filter(({ name }) => /\.(css|js)$/.test(name));
  const hashes = await Promise.all(
    assets.map(async ({ path }) =>
      createHash("sha256")
        .update(await readFile(path))
        .digest("hex"),
    ),
  );
  const packsDir = new URL(
    "../content/localization/messages/",
    import.meta.url,
  );
  const packs = await Promise.all(
    (await readdir(packsDir))
      .sort()
      .map(async (file) => [
        file.replace(".json", ""),
        (await stat(new URL(file, packsDir))).size,
      ]),
  );
  if (process.argv.includes("--evidence")) {
    const directory = new URL(
      "../docs/localization/evidence/",
      import.meta.url,
    );
    await mkdir(directory, { recursive: true });
    for (const [name, url, width, height] of [
      ["ko-desktop", production + "/ko/settings/", 1280, 950],
      ["ar-mobile", preview + "/ar/settings/", 390, 900],
      ["zh-hant-mobile", preview + "/zh-hant/subjects/", 390, 900],
    ]) {
      await productPage.setViewportSize({ width, height });
      await productPage.goto(url);
      await productPage.screenshot({
        path: fileURLToPath(new URL(name + ".png", directory)),
        fullPage: name !== "zh-hant-mobile",
      });
    }
  }
  console.log(
    JSON.stringify(
      {
        node: process.version,
        platform: process.platform,
        chromium: browser.version(),
        files: fileSizes.length,
        bytes,
        html,
        cssAndJs: assets.length,
        duplicateAssetContents: hashes.length - new Set(hashes).size,
        firstLocaleMs,
        firstRequests,
        firstPaint,
        switchMs,
        switchRequests,
        productionRequests: firstProductionRequests,
        packs: Object.fromEntries(packs),
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
  server.close();
  product.close();
}
