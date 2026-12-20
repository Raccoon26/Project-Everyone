import { chromium } from "@playwright/test";
import {
  createReviewServer,
  gradingReviewRoot,
} from "./design-review-server.mjs";
import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";

const server = createReviewServer(gradingReviewRoot);
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({
  args: ["--disable-background-networking", "--disable-crashpad"],
});
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 820 },
    locale: "ja-JP",
  });
  const page = await context.newPage();
  const requests = [];
  page.on("request", (request) =>
    requests.push({ url: request.url(), type: request.resourceType() }),
  );
  const measure = async (path, selector, text) => {
    const from = requests.length;
    const start = performance.now();
    await page.goto(origin + path, { waitUntil: "load" });
    await page
      .locator(selector)
      .filter({ hasText: text })
      .first()
      .waitFor({ state: "visible" });
    const ms = performance.now() - start;
    await page.waitForFunction(
      () => performance.getEntriesByName("first-contentful-paint").length > 0,
    );
    const timing = await page.evaluate(() => {
      const entries = performance.getEntriesByType("resource");
      return {
        fcp:
          performance.getEntriesByName("first-contentful-paint")[0]
            ?.startTime ?? null,
        transferredBytes: entries.reduce(
          (total, entry) => total + entry.transferSize,
          0,
        ),
        resources: entries.length,
        jsHeapBytes: performance.memory?.usedJSHeapSize ?? null,
        scrollWidth: document.documentElement.scrollWidth,
      };
    });
    return { path, ms, requests: requests.slice(from).length, ...timing };
  };
  const textbook = await measure(
    "/ja/courses/reader-math/textbook/?material-language=ja&material-translation=translation%3Adev22-fixture-reader-math-ja%401",
    "h1",
    "数えることの基礎",
  );
  const practice = await measure(
    "/ja/practice/?item=question%3Adev08-1&revision=1&language=ja&translation=translation%3Adev22-fixture-fraction-ja%401",
    "[data-bank-heading]",
    "二つの分数を比べる",
  );
  const from = requests.length;
  await page.getByRole("radio", { name: "2分の1" }).check();
  const start = performance.now();
  await page.locator("[data-gr-check]").click();
  await page
    .locator(
      '[data-gr-translation="translation:dev22-fixture-fraction-feedback-ja@1"]',
    )
    .waitFor();
  const feedback = {
    ms: performance.now() - start,
    requests: requests
      .slice(from)
      .map((request) => new URL(request.url).pathname),
  };
  const search = await measure(
    "/ja/search/?library=1&sq=" +
      encodeURIComponent("二つの分数") +
      "&s-kind=question&s-language=ja",
    "[data-library-list]",
    "二つの分数を比べる",
  );
  const catalog = JSON.parse(
    await readFile(join(gradingReviewRoot, "offline-catalog.json"), "utf8"),
  );
  const pack = catalog.packs.find((pack) => pack.path === "/ja/practice/");
  const entries = await readdir(join(gradingReviewRoot, "_astro"), {
    withFileTypes: true,
  });
  let cssBytes = 0,
    jsBytes = 0;
  for (const entry of entries) {
    if (entry.isFile() && /\.(?:js|css)$/.test(entry.name)) {
      const bytes = (await stat(join(gradingReviewRoot, "_astro", entry.name)))
        .size;
      if (entry.name.endsWith(".js")) jsBytes += bytes;
      else cssBytes += bytes;
    }
  }
  console.log(
    JSON.stringify(
      {
        chromium: browser.version(),
        node: process.version,
        viewport: "390x820",
        textbook,
        practice,
        feedback,
        search,
        pack: {
          files: pack.files,
          bytes: pack.bytes,
          manifestBytes: pack.manifestBytes,
        },
        cssBytes,
        jsBytes,
        externalRequests: requests
          .filter((request) => !request.url.startsWith(origin + "/"))
          .map((request) => request.url),
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
