import { mkdir, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import {
  createReviewServer,
  gradingReviewRoot,
  productRoot,
} from "./design-review-server.mjs";

const server = createReviewServer(gradingReviewRoot);
const origin = await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () =>
    resolve("http://127.0.0.1:" + server.address().port),
  );
});
const browser = await chromium.launch();
const filter = (page, key) =>
  page.locator("[data-bank-form] [name=" + key + "]");
async function open(page, item, path = "/en/practice/") {
  const response = await page.goto(origin + path);
  if (item) {
    await filter(page, "unit").selectOption("unit:dev08-question-" + item);
    await filter(page, "count").fill("1");
    await page.locator("[data-bank-form] button[type=submit]").click();
    await page
      .locator("[data-bank-fields] :is(input,textarea,select)")
      .first()
      .waitFor();
  }
  return response;
}
async function submit(page) {
  await page.locator("[data-bank-review]").click();
  const start = performance.now();
  await page.locator("[data-bank-submit]").click();
  await page.locator("[data-gr-results]").waitFor();
  return performance.now() - start;
}
async function breakdown(root) {
  const files = (
    await readdir(root, { recursive: true, withFileTypes: true })
  ).filter((item) => item.isFile());
  let bytes = 0;
  for (const file of files)
    bytes += (await stat(join(file.parentPath, file.name))).size;
  return { files: files.length, bytes };
}
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 820 } });
  const cdp = await page.context().newCDPSession(page);
  const requests = [];
  page.on("request", (request) => requests.push(request.url()));
  const resource = () =>
    page.evaluate(() =>
      performance.getEntriesByType("resource").map((entry) => ({
        path: new URL(entry.name).pathname,
        bytes: entry.encodedBodySize,
      })),
    );
  const response = await open(page);
  await filter(page, "unit").selectOption("unit:dev08-question-1");
  await filter(page, "count").fill("1");
  const initial = await resource();
  if (initial.some(({ path }) => path.startsWith("/grading-bank/")))
    throw new Error("Unexpected initial answer traffic");
  const before = await cdp.send("Runtime.getHeapUsage");
  await page.locator("[data-bank-form] button[type=submit]").click();
  await page.getByRole("radio", { name: "One third" }).check();
  const submitMs = await submit(page);
  const batch = await resource();
  await page.locator("[data-gr-summary] li button").first().click();
  const begin = performance.now();
  await page
    .getByRole("button", { name: "View answer and explanation" })
    .click();
  await page.locator("[data-gr-feedback]").waitFor();
  const explanationMs = performance.now() - begin;
  const done = await resource();
  const after = await cdp.send("Runtime.getHeapUsage");
  const bytes = (list) => list.reduce((sum, { bytes }) => sum + bytes, 0);
  console.log(
    JSON.stringify(
      {
        browser: browser.version(),
        viewport: "390×820 CSS px",
        initialHtmlBytes: (await response.body()).length,
        initialAssetRequests: initial.length,
        initialAssetBytes: bytes(initial),
        answerRequests: batch.filter(({ path }) =>
          path.startsWith("/grading-bank/models/"),
        ),
        feedbackRequests: done.filter(({ path }) =>
          path.startsWith("/grading-bank/feedback/"),
        ),
        submitMs,
        explanationMs,
        beforeJsHeapBytes: before.usedSize,
        afterJsHeapBytes: after.usedSize,
        externalRequests: requests.filter(
          (url) => !url.startsWith(origin + "/"),
        ).length,
        product: await breakdown(productRoot),
        gradingReview: await breakdown(gradingReviewRoot),
      },
      null,
      2,
    ),
  );
  await page.close();
  if (process.argv.includes("--evidence")) {
    const destination = new URL("../docs/grading/evidence/", import.meta.url);
    await mkdir(destination, { recursive: true });
    for (const [name, width, item, path, answer, stage] of [
      ["desktop-choice", 1180, 1, "/en/practice/", "One half", "question"],
      ["mobile-partial", 390, 22, "/en/practice/", "4", "detail"],
      ["worked-solution", 850, 1, "/en/practice/", "One third", "feedback"],
      ["rtl-symbolic-deferred", 390, 14, "/ar/practice/", "2q*q/q", "detail"],
      [
        "dark-rubric",
        820,
        23,
        "/en/practice/",
        "Suppose an element belongs to both sets.",
        "feedback",
      ],
      ["session-summary", 1180, 1, "/en/practice/", "One half", "summary"],
    ]) {
      const sample = await browser.newPage({
        viewport: { width, height: 860 },
      });
      try {
        await open(sample, item, path);
        if (name === "dark-rubric")
          await sample.locator("[data-theme-picker]").selectOption("dark");
        if (item === 1)
          await sample.getByRole("radio", { name: answer }).check();
        else
          await sample
            .locator("[data-bank-fields] :is(input,textarea)")
            .first()
            .fill(answer);
        if (stage !== "question") await submit(sample);
        if (["detail", "feedback"].includes(stage)) {
          await sample.locator("[data-gr-summary] li button").first().click();
          if (stage === "feedback") {
            await sample
              .getByRole("button", { name: "View answer and explanation" })
              .click();
            await sample.locator("[data-gr-feedback]").waitFor();
          }
        }
        const focus = sample.locator(
          stage === "question"
            ? "[data-bank-heading]"
            : stage === "summary"
              ? "[data-gr-overview]"
              : "[data-gr-detail]",
        );
        await focus.evaluate((element) =>
          element.scrollIntoView({ block: "start" }),
        );
        await sample.screenshot({
          path: new URL(name + ".png", destination).pathname,
          animations: "disabled",
        });
      } finally {
        await sample.close();
      }
    }
  }
} finally {
  await browser.close();
  server.close();
}
