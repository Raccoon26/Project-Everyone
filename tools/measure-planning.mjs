import { chromium } from "@playwright/test";
import { cpus, totalmem } from "node:os";
import {
  createReviewServer,
  gradingReviewRoot,
} from "./design-review-server.mjs";

const sizes = process.argv.slice(2).map(Number);
if (!sizes.length) sizes.push(1000, 10000, 100000);
const server = createReviewServer(gradingReviewRoot);
await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", resolve);
});
let browser;
try {
  browser = await chromium.launch();
  console.log(
    JSON.stringify({
      platform: process.platform,
      node: process.version,
      browser: browser.version(),
      cpu: cpus()[0]?.model,
      systemBytes: totalmem(),
    }),
  );
  for (const size of sizes) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(
      `http://127.0.0.1:${server.address().port}/planning-check/`,
    );
    await page.waitForFunction(
      () => typeof globalThis.runPlanningBenchmark === "function",
    );
    const session = await context.newCDPSession(page);
    let peak = 0;
    const interval = globalThis.setInterval(() => {
      void session
        .send("Runtime.getHeapUsage")
        .then(({ usedSize }) => {
          peak = Math.max(peak, usedSize);
        })
        .catch(() => undefined);
    }, 250);
    try {
      console.log(
        JSON.stringify({
          ...(await page.evaluate(
            (value) => globalThis.runPlanningBenchmark(value),
            size,
          )),
          peakBrowserHeapBytes: peak,
        }),
      );
    } finally {
      globalThis.clearInterval(interval);
      await context.close();
    }
  }
} finally {
  await browser?.close();
  server.close();
}
