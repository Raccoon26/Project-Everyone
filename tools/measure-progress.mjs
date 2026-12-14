import { chromium } from "@playwright/test";
import { cpus, release, totalmem } from "node:os";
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
const origin = "http://127.0.0.1:" + server.address().port;
const browser = await chromium.launch();
console.log(
  JSON.stringify({
    node: process.version,
    platform: process.platform,
    kernel: release(),
    cpu: cpus()[0]?.model,
    systemBytes: totalmem(),
    browser: browser.version(),
  }),
);
try {
  for (const size of sizes) {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
    });
    const page = await context.newPage();
    await page.goto(origin + "/progress-check/");
    await page.waitForFunction(
      () => typeof globalThis.runProgressBenchmark === "function",
    );
    const session = await context.newCDPSession(page);
    let maximum = 0;
    const sampler = globalThis.setInterval(() => {
      void session
        .send("Runtime.getHeapUsage")
        .then(({ usedSize }) => {
          maximum = Math.max(maximum, usedSize);
        })
        .catch(() => undefined);
    }, 250);
    try {
      const result = await page.evaluate(
        (size) => globalThis.runProgressBenchmark(size),
        size,
      );
      console.log(
        JSON.stringify({ ...result, peakSampledBrowserJsHeapBytes: maximum }),
      );
    } finally {
      globalThis.clearInterval(sampler);
      await context.close();
    }
  }
} finally {
  await browser.close();
  server.close();
}
