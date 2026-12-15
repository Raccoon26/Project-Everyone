import { cpus, totalmem, release } from "node:os";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { chromium } from "@playwright/test";
import {
  createReviewServer,
  gradingReviewRoot,
} from "./design-review-server.mjs";

const sizes = process.argv
  .slice(2)
  .filter((value) => !value.startsWith("--"))
  .map(Number);
if (!sizes.length) sizes.push(1000, 10000, 100000, 500000);
const limited = process.argv.includes("--limited");
const persistent =
  process.argv.includes("--persistent") ||
  (!process.argv.includes("--temporary") &&
    sizes.some((size) => size >= 500_000));
const repository = await realpath(resolve(import.meta.dirname, ".."));
const reports = resolve(
  repository,
  process.env.PE_TEST_OUTPUT ?? "test-results",
);
if (!reports.startsWith(repository + sep))
  throw new Error("Use a project directory for benchmark output");
await mkdir(reports, { recursive: true });
const scratch = await realpath(reports);
if (!scratch.startsWith(repository + sep))
  throw new Error("Benchmark output must stay in the repository");
const server = createReviewServer(gradingReviewRoot);
await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", resolve);
});
let browser;
try {
  const launch = {
    executablePath: process.env.PE_CHROMIUM_EXECUTABLE,
    args: ["--disable-background-networking", "--disable-crashpad"],
  };
  if (!persistent) browser = await chromium.launch(launch);
  let announced = false;
  for (const size of sizes) {
    const settings = {
      viewport: limited
        ? { width: 320, height: 640 }
        : { width: 1280, height: 900 },
    };
    const profile = persistent
      ? await mkdtemp(join(scratch, "offline-profile-"))
      : undefined;
    const context = profile
      ? await chromium.launchPersistentContext(profile, {
          ...launch,
          ...settings,
        })
      : await browser.newContext(settings);
    const page = context.pages()[0] ?? (await context.newPage());
    const session = await context.newCDPSession(page);
    if (limited)
      await session.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    let peak = 0;
    const sampler = globalThis.setInterval(
      () =>
        void session
          .send("Runtime.getHeapUsage")
          .then(({ usedSize }) => {
            peak = Math.max(peak, usedSize);
          })
          .catch(() => undefined),
      500,
    );
    try {
      if (!announced) {
        console.log(
          JSON.stringify({
            platform: process.platform,
            os: release(),
            cpu: cpus()[0]?.model,
            ram: totalmem(),
            browser: (await session.send("Browser.getVersion")).product,
            node: process.version,
            limited,
            persistent,
          }),
        );
        announced = true;
      }
      const start = performance.now();
      await page.goto(
        "http://127.0.0.1:" + server.address().port + "/progress-check/",
      );
      await page.waitForFunction(
        () => typeof globalThis.runOfflineBenchmark === "function",
      );
      const firstScreenMs = Math.round((performance.now() - start) * 10) / 10;
      const result = await page.evaluate(
        (value) => globalThis.runOfflineBenchmark(value),
        size,
      );
      console.log(
        JSON.stringify({
          ...result,
          firstScreenMs,
          sampledPeakBrowserHeapBytes: peak,
        }),
      );
    } catch (error) {
      const storage = await page
        .evaluate(() => globalThis.navigator.storage.estimate())
        .catch(() => undefined);
      console.error(JSON.stringify({ size, storage }));
      throw error;
    } finally {
      globalThis.clearInterval(sampler);
      await context.close();
      // The directory was created from this verified, project-local scratch path.
      if (profile && profile.startsWith(scratch + sep + "offline-profile-"))
        await rm(profile, {
          recursive: true,
          force: true,
          maxRetries: 5,
          retryDelay: 200,
        });
    }
  }
} finally {
  await browser?.close();
  server.close();
}
