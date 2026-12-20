import assert from "node:assert/strict";
import { readFile, realpath } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { chromium } from "@playwright/test";
import {
  createReviewServer,
  gradingReviewRoot,
} from "./design-review-server.mjs";

const repository = await realpath(resolve(import.meta.dirname, ".."));
const resultPath = await realpath(resolve(process.argv[2]));
assert(resultPath.startsWith(repository + sep));
const result = (await readFile(resultPath, "utf8"))
  .split(/\r?\n/u)
  .filter((line) => line.startsWith("{"))
  .map((line) => JSON.parse(line))
  .findLast((row) => row.catalogFits !== undefined);
assert(result?.catalogFits);
const root = await realpath(result.root);
assert(root.startsWith(repository + sep));
const catalog = JSON.parse(
  await readFile(join(root, "question-bank/catalog.json"), "utf8"),
);
const server = createReviewServer(gradingReviewRoot);
const original = server.listeners("request")[0];
server.removeListener("request", original);
server.on("request", async (req, res) => {
  const path = new URL(req.url, "http://127.0.0.1").pathname;
  if (
    !/^\/question-bank\/(?:catalog\.json|pages\/[1-9]\d*\.json|items\/9000001\/)$/u.test(
      path,
    )
  )
    return original(req, res);
  try {
    const html = path.endsWith("/");
    const body = await readFile(join(root, path, html ? "index.html" : ""));
    res
      .writeHead(200, {
        "Content-Type": html
          ? "text/html; charset=utf-8"
          : "application/json; charset=utf-8",
        "Content-Length": body.length,
        "Cache-Control": "no-store",
      })
      .end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({
  args: ["--disable-background-networking", "--disable-crashpad"],
});
const samples = Number(process.argv[3] ?? 5);
assert(Number.isInteger(samples) && samples >= 1 && samples <= 20);
const ready = (page) =>
  page.waitForFunction(
    () =>
      !document.querySelector("[data-bank-form] button[type=submit]")
        ?.disabled && !document.querySelector("[data-bank-form]")?.hidden,
  );
const p = (values, fraction) =>
  [...values].sort((a, b) => a - b)[Math.ceil(values.length * fraction) - 1];
try {
  for (const setting of [
    { width: 1440, height: 900, cpu: 1 },
    { width: 320, height: 640, cpu: 4 },
  ]) {
    const values = [];
    for (let i = 0; i < samples; i++) {
      const context = await browser.newContext({
        viewport: { width: setting.width, height: setting.height },
        locale: "en-US",
      });
      try {
        const page = await context.newPage();
        const cdp = await context.newCDPSession(page);
        if (setting.cpu > 1)
          await cdp.send("Emulation.setCPUThrottlingRate", {
            rate: setting.cpu,
          });
        const external = [];
        page.on("request", (request) => {
          if (!request.url().startsWith(origin + "/"))
            external.push(request.url());
        });
        let start = performance.now();
        await page.goto(origin + "/en/practice/");
        await ready(page);
        const firstMs = performance.now() - start;
        const control = page.locator('[data-bank-form] [name="page"]');
        const controlType = await control.evaluate((element) =>
          element.tagName.toLowerCase(),
        );
        const options = await control.locator("option").count();
        const initial = await page.evaluate(() =>
          performance
            .getEntriesByType("resource")
            .filter((entry) =>
              new URL(entry.name).pathname.startsWith("/question-bank/"),
            )
            .map((entry) => ({
              bytes: entry.encodedBodySize,
              path: new URL(entry.name).pathname,
            })),
        );
        assert(initial.every((item) => !item.path.includes("/items/")));
        const firstHeap = (await cdp.send("Runtime.getHeapUsage")).usedSize;
        const nextPage = Math.max(2, Math.floor(catalog.indices.all.pages / 2));
        const loaded = page.waitForResponse((response) =>
          /\/question-bank\/pages\/\d+\.json$/u.test(
            new URL(response.url()).pathname,
          ),
        );
        start = performance.now();
        if (controlType === "select")
          await control.selectOption(String(nextPage));
        else {
          await control.fill(String(nextPage));
          await control.press("Tab");
        }
        await loaded;
        await ready(page);
        const pageMs = performance.now() - start;
        assert.equal(await control.inputValue(), String(nextPage));
        const filter = page.waitForResponse((response) =>
          /\/question-bank\/pages\/\d+\.json$/u.test(
            new URL(response.url()).pathname,
          ),
        );
        start = performance.now();
        await page
          .locator('[data-bank-form] [name="discipline"]')
          .selectOption("discipline:01");
        await filter;
        await ready(page);
        const filterMs = performance.now() - start;
        assert.equal(await control.inputValue(), "1");
        const detailUrl =
          origin +
          "/en/practice/?item=" +
          encodeURIComponent(result.exactSample.id) +
          "&revision=" +
          result.exactSample.revision;
        start = performance.now();
        await page.goto(detailUrl);
        await page
          .locator("[data-bank-heading]")
          .filter({ hasText: result.exactSample.id })
          .waitFor();
        await page
          .locator("[data-bank-fields] :is(input,select,textarea)")
          .first()
          .waitFor();
        const detailMs = performance.now() - start;
        assert(await page.locator("[data-bank-prompt]").textContent());
        assert.equal(external.length, 0);
        const detailHeap = (await cdp.send("Runtime.getHeapUsage")).usedSize;
        values.push({
          firstMs,
          pageMs,
          filterMs,
          detailMs,
          firstHeap,
          detailHeap,
          initialRequests: initial.length,
          initialBytes: initial.reduce((sum, item) => sum + item.bytes, 0),
          options,
          controlType,
        });
      } finally {
        await context.close();
      }
    }
    const metrics = Object.fromEntries(
      Object.keys(values[0])
        .filter((key) => typeof values[0][key] === "number")
        .map((key) => [
          key,
          {
            p50: p(
              values.map((value) => value[key]),
              0.5,
            ),
            p95: p(
              values.map((value) => value[key]),
              0.95,
            ),
          },
        ]),
    );
    console.log(
      JSON.stringify({
        questions: result.syntheticQuestions,
        pages: catalog.indices.all.pages,
        setting,
        sample: result.exactSample,
        control: values[0].controlType,
        values,
        metrics,
        externalRequests: 0,
      }),
    );
  }
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
