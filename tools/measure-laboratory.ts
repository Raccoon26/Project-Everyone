import { chromium, type Page } from "@playwright/test";
import { cpus, release, totalmem } from "node:os";
import { publication } from "../packages/content-schema/src/publication.ts";
import { validateRegistry } from "../packages/content-schema/src/validation.ts";
import { projectLabs } from "../packages/learning-engine/src/lab-catalog.ts";
import { labRecords } from "../tests/fixtures/laboratory.ts";
import { textbookFixture } from "../tests/fixtures/learning.ts";
import {
  createReviewServer,
  gradingReviewRoot,
} from "./design-review-server.mjs";

const fixture = textbookFixture((disciplines, existing) => {
  const base = labRecords(disciplines, existing);
  const runs = base.filter(
    ({ kind, revision }) => kind === "experiment" && revision === 1,
  );
  return [
    ...base,
    ...Array.from({ length: 1000 }, (_, i) => ({
      ...runs[i % runs.length]!,
      id: `experiment:scale-lab-${i}`,
    })),
  ];
});
const elapsed = (start: number) =>
  Math.round((performance.now() - start) * 10) / 10;
const began = performance.now();
const registry = validateRegistry(fixture.registry);
const validated = elapsed(began);
const next = performance.now();
const labs = projectLabs(publication(registry, fixture.release).records);
console.log(
  JSON.stringify({
    platform: process.platform,
    os: release(),
    cpu: cpus()[0]?.model,
    ram: totalmem(),
    node: process.version,
    scaleOnlySynthetic: 1000,
    uniqueSynthetic: new Set(labs.map(({ row }) => row.id)).size,
    modelRevisions: labs.length,
    validationMs: validated,
    publicationAndChecksMs: elapsed(next),
    peakNodeRssKiB: process.resourceUsage().maxRSS,
  }),
);
if (!process.argv.includes("--browser")) process.exit(0);

const server = createReviewServer(gradingReviewRoot);
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
if (!address || typeof address === "string")
  throw new Error("Missing loopback server");
const origin = `http://127.0.0.1:${address.port}`;
const path = "/en/laboratory/lab-orbit/1/";
const browser = await chromium.launch();
const run = async (page: Page) => {
  const start = performance.now();
  await page.locator("[data-lab-run]").click();
  await page.getByText("Observations ready", { exact: true }).waitFor();
  return elapsed(start);
};
try {
  for (const limit of [1, 4]) {
    const viewport =
      limit === 1 ? { width: 1280, height: 900 } : { width: 320, height: 640 };
    const context = await browser.newContext({ viewport });
    try {
      const page = await context.newPage();
      const outbound = new Set<string>();
      page.on("request", (request) => {
        if (new URL(request.url()).origin !== origin)
          outbound.add(request.url());
      });
      const session = await context.newCDPSession(page);
      await session.send("Emulation.setCPUThrottlingRate", { rate: limit });
      await session.send("Performance.enable");
      const heap = async () =>
        (await session.send("Performance.getMetrics")).metrics.find(
          ({ name }) => name === "JSHeapUsedSize",
        )!.value;
      const initial = performance.now();
      await page.goto(origin + path);
      await page.locator("[data-lab-run]").waitFor();
      await page.waitForFunction(
        () =>
          !document.querySelector<HTMLButtonElement>("[data-lab-run]")!
            .disabled,
      );
      const first = elapsed(initial);
      const twoD = await page.evaluate(() =>
        performance
          .getEntriesByType("resource")
          .map((entry) => entry as PerformanceResourceTiming)
          .filter((entry) => entry.name.endsWith(".js"))
          .map(({ name, duration, encodedBodySize }) => ({
            name: new URL(name).pathname,
            ms: duration,
            bytes: encodedBodySize,
          })),
      );
      const firstRun = await run(page);
      const cpuMs = Number(
        await page.locator("[data-laboratory]").getAttribute("data-lab-cpu-ms"),
      );
      const before3d = performance.now();
      await page.locator("[data-lab-open3d]").click();
      await page.locator("[data-lab-space]").waitFor();
      const ready3dMs = elapsed(before3d);
      const asset3d = await page.evaluate(() => {
        const entry = performance
          .getEntriesByType("resource")
          .find((item) =>
            /\/_astro\/orbit[.\w-]*\.js/u.test(item.name),
          ) as PerformanceResourceTiming;
        return { bytes: entry.encodedBodySize, ms: entry.duration };
      });
      await page.getByRole("button", { name: "Return to 2D view" }).click();
      const closedCanvas = await page
        .locator("[data-lab-space]")
        .evaluate((canvas) => ({
          width: (canvas as HTMLCanvasElement).width,
          height: (canvas as HTMLCanvasElement).height,
        }));
      await session.send("HeapProfiler.collectGarbage");
      const heapBase = await heap();
      let peak = heapBase;
      const times = [];
      for (let i = 0; i < 20; i++) {
        const changedInput = performance.now();
        await page.locator("[name=radius]").fill(i % 2 ? "2" : "3");
        await run(page);
        times.push(elapsed(changedInput));
        peak = Math.max(peak, await heap());
      }
      await session.send("HeapProfiler.collectGarbage");
      const heapAfterRuns = await heap();

      await page.goto(origin + "/en/laboratory/lab-frequency/1/");
      await page.waitForFunction(
        () =>
          !document.querySelector<HTMLButtonElement>("[data-lab-run]")!
            .disabled,
      );
      const cancelMs = await page.evaluate(async () => {
        const start = performance.now();
        return new Promise<number>((resolve) => {
          const status = document.querySelector("[data-lab-status]")!;
          const observer = new MutationObserver(() => {
            if (status.textContent !== "Run cancelled") return;
            observer.disconnect();
            resolve(performance.now() - start);
          });
          observer.observe(status, { childList: true });
          document.querySelector<HTMLButtonElement>("[data-lab-run]")!.click();
          document.querySelector<HTMLButtonElement>("[data-lab-stop]")!.click();
        });
      });
      await page.goto(origin + "/en/laboratory/");
      const clientDetached =
        (await page.locator("[data-laboratory]").count()) === 0;
      await page.close();
      console.log(
        JSON.stringify({
          browser: browser.version(),
          viewport,
          throttle: limit,
          first,
          firstRun,
          cpuMs,
          ready3dMs,
          downloadedJavascript: twoD,
          asset3d,
          closedCanvas,
          changedInputP50: times.sort((a, b) => a - b)[9],
          cancelMs,
          heapBase,
          samplePeakHeap: peak,
          heapAfterRuns,
          clientDetached,
          openPagesAfterClose: context.pages().length,
          externalRequests: [...outbound],
        }),
      );
    } finally {
      await context.close();
    }
  }
  const connected = await browser.newContext();
  try {
    const page = await connected.newPage();
    await page.goto(origin + "/en/offline/");
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    const catalog = await (
      await page.request.get(origin + "/offline-catalog.json")
    ).json();
    const pack = catalog.packs.find(
      (item: { path: string }) => item.path === path,
    );
    const item = page.locator(`[data-pack-id="${pack.id}"]`);
    await item.getByRole("button", { name: "Download", exact: true }).click();
    await item.getByRole("link", { name: "Open saved material" }).waitFor();
    await connected.setOffline(true);
    const start = performance.now();
    await page.goto(origin + path);
    await run(page);
    console.log(
      JSON.stringify({
        offlineMs: elapsed(start),
        packBytes: pack.bytes,
        packFiles: pack.files,
      }),
    );
  } finally {
    await connected.close();
  }
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
