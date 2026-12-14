import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";
import {
  createReviewServer,
  questionReviewRoot,
} from "./design-review-server.mjs";

const server = createReviewServer(questionReviewRoot);
const origin = await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () =>
    resolve("http://127.0.0.1:" + server.address().port),
  );
});
const browser = await chromium.launch();
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 820 },
  });
  try {
    const page = await context.newPage();
    const requestUrls = [];
    page.on("request", (request) => requestUrls.push(request.url()));
    const t0 = performance.now();
    const ready = () => page.getByRole("button", { name: "Start practice" });
    const response = await page.goto(origin + "/en/practice/");
    await ready().waitFor();
    const startMs = performance.now() - t0;
    const assets = () =>
      page.evaluate(() =>
        performance.getEntriesByType("resource").map((entry) => ({
          path: new URL(entry.name).pathname,
          bytes: entry.encodedBodySize,
        })),
      );
    const initially = await assets();
    if (initially.some(({ path }) => path.includes("/question-bank/items/")))
      throw new Error("Initial view loaded question bodies");
    await page.getByLabel("Questions to select").fill("3");
    const firstStart = performance.now();
    await ready().click();
    await page.locator("[data-bank-heading]").waitFor();
    await page
      .locator("[data-bank-fields] :is(input,select,textarea)")
      .first()
      .waitFor();
    const firstMs = performance.now() - firstStart;
    const first = await assets();
    const nextStart = performance.now();
    await page.getByRole("button", { name: "Next page" }).click();
    await page.getByText("2 of 3", { exact: true }).waitFor();
    const nextMs = performance.now() - nextStart;
    const next = await assets();

    const bodyBytes = (entries) =>
      entries.reduce((sum, { bytes }) => sum + bytes, 0);
    console.log(
      JSON.stringify(
        {
          browser: browser.version(),
          viewport: "390×820 CSS px",
          initialHtmlBytes: (await response.body()).length,
          initialAssetBytes: bodyBytes(initially),
          initialAssetRequests: initially.length,
          initialQuestionIndexBytes: bodyBytes(
            initially.filter(({ path }) => path.startsWith("/question-bank/")),
          ),
          readyMs: Number(startMs.toFixed(1)),
          firstQuestionAdditionalBytes: bodyBytes(
            first.slice(initially.length),
          ),
          firstQuestionAdditionalRequests: first.length - initially.length,
          firstQuestionMs: Number(firstMs.toFixed(1)),
          nextQuestionAdditionalBytes: bodyBytes(next.slice(first.length)),
          nextQuestionAdditionalRequests: next.length - first.length,
          nextQuestionMs: Number(nextMs.toFixed(1)),
          externalRequests: requestUrls.filter(
            (url) => !url.startsWith(origin + "/"),
          ).length,
        },
        null,
        2,
      ),
    );
  } finally {
    await context.close();
  }

  if (process.argv.includes("--evidence")) {
    const destination = new URL("../docs/questions/evidence/", import.meta.url);
    await mkdir(destination, { recursive: true });
    for (const [name, width, path, unit, mode, stage] of [
      ["selection", 1180, "/en/practice/", "", "fixed", "selection"],
      [
        "fixed-math",
        1180,
        "/en/practice/",
        "unit:counting",
        "fixed",
        "question",
      ],
      [
        "listening-mobile",
        390,
        "/en/practice/",
        "unit:dev07-question-10",
        "fixed",
        "question",
      ],
      ["generated-dark", 820, "/en/practice/", "", "generated", "question"],
      [
        "rtl-map",
        390,
        "/ar/practice/",
        "unit:dev07-question-6",
        "fixed",
        "question",
      ],
      [
        "submission",
        820,
        "/en/practice/",
        "unit:counting",
        "fixed",
        "submission",
      ],
    ]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      try {
        await page.goto(
          origin + path + (unit ? "?unit=" + encodeURIComponent(unit) : ""),
        );
        const start = page.getByRole("button", { name: "Start practice" });
        await start.waitFor();
        if (name === "generated-dark") {
          await page.locator("[data-theme-picker]").selectOption("dark");
          await page.getByLabel("Reproduction seed").fill("4108");
        }
        if (stage !== "selection") {
          await page.getByLabel("Questions to select").fill("1");
          await page.locator("[name=mode]").selectOption(mode);
          await start.click();
          await page
            .locator("[data-bank-fields] :is(input,textarea,select)")
            .first()
            .waitFor();
          if (stage === "submission") {
            await page.getByRole("radio", { name: "One half" }).check();
            await page
              .getByRole("button", { name: "Review before submitting" })
              .click();
            await page
              .getByRole("button", { name: "Confirm submission" })
              .click();
          }
        }
        if (name === "rtl-map")
          await page
            .locator('[data-media-kind="map"]')
            .scrollIntoViewIfNeeded();
        if (name === "listening-mobile")
          await page.locator("audio").scrollIntoViewIfNeeded();
        await page.screenshot({
          path: new URL(name + ".png", destination).pathname,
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
