import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  stat,
} from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { chromium } from "@playwright/test";
import {
  createReviewServer,
  gradingReviewRoot,
  productRoot,
} from "./design-review-server.mjs";
import {
  activatePacked,
  estimatePacking,
  stagePacked,
} from "./packed-release.ts";
import {
  manifestSchema,
  pointerSchema,
  location,
} from "../packages/content-schema/src/search/model.ts";
import { manifestSchema as snapshotSchema } from "../packages/content-schema/src/snapshot.ts";
import {
  PackedReader,
  packedRoot,
} from "../packages/content-schema/src/packed-assets.ts";
import { sha256 } from "../packages/content-schema/src/canonical.ts";
import { assessStaticBudget } from "./usage-model.ts";

const repository = await realpath(resolve(import.meta.dirname, ".."));
async function inside(path: string) {
  const value = await realpath(resolve(repository, path));
  assert(value.startsWith(repository + sep), "Use an isolated project path");
  return value;
}
const list = async (root: string) =>
  (await readdir(root, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
const pathOf = (root: string, file: string) =>
  "/" +
  relative(root, file)
    .split(sep)
    .join("/")
    .replace(/\/index\.html$/u, "/");
const decode = (line: string) => JSON.parse(line);
const targetArgument = process.argv.find((value) =>
  value.startsWith("--target="),
);
const packingOptions = targetArgument
  ? {
      targetBytes: Number(targetArgument.split("=")[1]),
      separateFamilies: true,
    }
  : {};
const reviewDigits = process.argv.includes("--prefix=2") ? 2 : 1;
if (process.argv.includes("--plan")) {
  const previous = await inside(process.argv[3] ?? ".git/dev23-runtime");
  const searchLog = (await readFile(join(previous, "search-all.jsonl"), "utf8"))
    .trim()
    .split(/\r?\n/u)
    .map(decode)
    .findLast((row) => row.count === 2000000);
  const bankLog = (await readFile(join(previous, "bank-2m.jsonl"), "utf8"))
    .trim()
    .split(/\r?\n/u)
    .map(decode)
    .findLast((row) => row.catalogFits === true);
  const releases = (
    await readFile(join(previous, "release-complete.jsonl"), "utf8")
  )
    .trim()
    .split(/\r?\n/u)
    .map(decode);
  const searchRoot = await inside(searchLog.root),
    bank = await inside(bankLog.root),
    release = await inside(releases[0].root);
  const entries: { path: string; bytes: number }[] = [];
  const pointerPath = join(searchRoot, "search-data/catalog.json");
  const pointer = pointerSchema.parse(
    JSON.parse(await readFile(pointerPath, "utf8")),
  );
  assert.equal(pointer.channel, "test");
  const manifest = manifestSchema.parse(
    JSON.parse(
      await readFile(join(searchRoot, location(pointer.manifest)), "utf8"),
    ),
  );
  assert.equal(manifest.channel, "test");
  const searchRefs = new Map([[pointer.manifest.sha256, pointer.manifest]]);
  for (const segment of manifest.segments)
    for (const item of [
      ...segment.documents,
      ...Object.values(segment.buckets),
    ])
      searchRefs.set(item.sha256, item);
  entries.push({
    path: "/search-data/catalog.json",
    bytes: (await stat(pointerPath)).size,
  });
  for (const ref of searchRefs.values()) {
    const path = location(ref);
    assert.equal((await stat(join(searchRoot, path))).size, ref.bytes);
    entries.push({ path, bytes: ref.bytes });
  }
  for (const file of await list(join(bank, "question-bank")))
    entries.push({ path: pathOf(bank, file), bytes: (await stat(file)).size });
  for (const { partition } of releases.filter((row) => row.partition)) {
    const base = join(
      release,
      `part-${partition.first}`,
      "releases",
      `scale-${partition.first}`,
    );
    const file = join(base, "manifest.json");
    const manifest = snapshotSchema.parse(
      JSON.parse(await readFile(file, "utf8")),
    );
    assert.equal(manifest.channel, "test");
    entries.push({
      path: `/release-data/part-${partition.first}/manifest.json`,
      bytes: (await stat(file)).size,
    });
    for (const ref of manifest.files) {
      assert.equal((await stat(join(base, ref.path))).size, ref.bytes);
      entries.push({
        path: `/release-data/part-${partition.first}/${ref.path}`,
        bytes: ref.bytes,
      });
    }
  }
  const shellFiles = (await list(productRoot)).length;
  const result = await estimatePacking(entries, 2, packingOptions);
  console.log(
    JSON.stringify({
      scope:
        "sizing from DEV-23 measured existing assets; no regenerated maximum dataset; omitted unbuilt detail/feedback/media",
      shellFiles,
      packingOptions,
      ...result,
      totalFiles: shellFiles + result.packedFiles,
      budget: assessStaticBudget(
        shellFiles + result.packedFiles,
        Math.max(result.maxPackBytes, result.maxIndexBytes),
      ),
    }),
  );
} else {
  const source = await inside(gradingReviewRoot);
  const parent = resolve(
    repository,
    process.env.PE_PACKED_OUTPUT ?? "test-results/packed-beta",
  );
  assert(parent.startsWith(repository + sep));
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(await inside(parent), "review-"));
  const files = await list(source);
  const packed = files.filter((file) =>
    /^\/(?:question-bank|grading-bank|search-data)\//u.test(
      pathOf(source, file),
    ),
  );
  const assets = await Promise.all(
    packed.map(async (file) => ({
      path: pathOf(source, file),
      bytes: await readFile(file),
    })),
  );
  assert.equal(
    JSON.parse(
      assets
        .find((item) => item.path === "/search-data/catalog.json")!
        .bytes.toString(),
    ).channel,
    "test",
  );
  const shellFiles = files.length - packed.length;
  const start = performance.now();
  const first = await stagePacked(
    root,
    "beta-review-initial",
    assets,
    reviewDigits,
    packingOptions,
  );
  const initial = await activatePacked(root, first, [], shellFiles);
  const firstObjects = new Set(await readdir(join(root, "objects")));
  const actualSource =
    assets.find((item) => item.path === "/question-bank/items/1/") ??
    assets.find((item) => item.path.startsWith("/question-bank/items/"))!;
  const extra = {
    path: "/question-bank/items/9000002/",
    bytes: Buffer.from(
      actualSource.bytes.toString() + "\n<!-- synthetic revision candidate -->",
    ),
  };
  const second = await stagePacked(
    root,
    "beta-review-update",
    [...assets, extra],
    reviewDigits,
    packingOptions,
  );
  const changed = (await readdir(join(root, "objects"))).filter(
    (file) => !firstObjects.has(file),
  );
  const updateBytes = (
    await Promise.all(changed.map((file) => stat(join(root, "objects", file))))
  ).reduce((sum, item) => sum + item.size, 0);
  await activatePacked(root, second, [], shellFiles);
  const reader = new PackedReader(
    async (path) =>
      new Uint8Array(await readFile(join(root, path.slice(packedRoot.length)))),
  );
  assert.equal(
    sha256(await reader.get(extra.path, 512 * 1024)),
    sha256(extra.bytes),
  );
  const began = performance.now();
  await activatePacked(root, first, [sha256(extra.bytes)], shellFiles);
  const rollbackMs = performance.now() - began;
  await assert.rejects(
    activatePacked(root, second, [], shellFiles),
    /withdrawn/u,
  );
  const totalFiles =
    shellFiles + (await readdir(join(root, "objects"))).length + 1;
  console.log(
    JSON.stringify({
      scope:
        "actual isolated grading review packed candidate; online common question/search client",
      root,
      packingOptions,
      prefixDigits: reviewDigits,
      originalAssets: assets.length,
      shellFiles,
      initial: {
        assets: initial.assets,
        files: initial.files,
        bytes: initial.bytes,
        max: initial.max,
      },
      totalFiles,
      updateFiles: changed.length,
      updateBytes,
      rollbackMs,
      elapsedMs: performance.now() - start,
      peakNodeRssKiB: process.resourceUsage().maxRSS,
    }),
  );
  const server = createReviewServer(source, root);
  const ordinary = createReviewServer(gradingReviewRoot);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  await new Promise<void>((resolve) =>
    ordinary.listen(0, "127.0.0.1", resolve),
  );
  const origin =
    "http://127.0.0.1:" +
    (server.address() as import("node:net").AddressInfo).port;
  assert.equal(
    (
      await fetch(
        origin + "/packed-assets/objects/" + second.manifest.sha256 + ".bin",
      )
    ).status,
    404,
  );
  const browser = await chromium.launch({
    args: ["--disable-background-networking", "--disable-crashpad"],
  });
  try {
    for (const mode of ["packed", "ordinary"] as const) {
      const target =
        mode === "packed"
          ? origin
          : "http://127.0.0.1:" +
            (ordinary.address() as import("node:net").AddressInfo).port;
      const isAsset = (url: string) =>
        /\/(?:packed-assets|question-bank|grading-bank|search-data)\//u.test(
          new URL(url).pathname,
        );
      for (const setting of [
        { width: 1440, height: 900, cpu: 1 },
        { width: 320, height: 640, cpu: 4 },
      ]) {
        const values: {
          searchMs: number;
          detailMs: number;
          initialRequests: number;
          detailRequests: number;
          transferred: number;
          detailBytes: number;
          heap: number;
          submitMs: number;
        }[] = [];
        for (let i = 0; i < 5; i++) {
          const context = await browser.newContext({
            viewport: { width: setting.width, height: setting.height },
          });
          const page = await context.newPage();
          const cdp = await context.newCDPSession(page);
          if (setting.cpu === 4) {
            await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
            await cdp.send("Network.emulateNetworkConditions", {
              offline: false,
              latency: 80,
              downloadThroughput: 625000,
              uploadThroughput: 125000,
            });
          }
          const requests: string[] = [];
          page.on("request", (request) => requests.push(request.url()));
          const time = performance.now();
          await page.goto(
            target + "/en/search/?library=1&sq=two+fractions&s-kind=question",
          );
          const result = page
            .locator("[data-library-list]")
            .getByRole("link", { name: "Two fractions", exact: true });
          await result.waitFor();
          const searchMs = performance.now() - time;
          const initialRequests = requests.filter(isAsset).length;
          const transferred = await page.evaluate(() =>
            performance
              .getEntriesByType("resource")
              .filter((entry) =>
                /\/(?:packed-assets|question-bank|grading-bank|search-data)\//u.test(
                  new URL(entry.name).pathname,
                ),
              )
              .reduce(
                (sum, entry) =>
                  sum + (entry as PerformanceResourceTiming).encodedBodySize,
                0,
              ),
          );
          const before = requests.length,
            detailStart = performance.now();
          await result.click();
          await page
            .locator("[data-bank-heading]")
            .filter({ hasText: "Two fractions" })
            .waitFor();
          await page.getByRole("radio", { name: "One third" }).waitFor();
          const detailMs = performance.now() - detailStart;
          const detailRequests = requests.slice(before).filter(isAsset).length;
          assert(
            requests.every(
              (url) =>
                url.startsWith(target + "/") &&
                (mode === "ordinary" ||
                  !/^\/(?:question-bank|grading-bank|search-data)\//u.test(
                    new URL(url).pathname,
                  )),
            ),
          );
          const detailBytes = await page.evaluate(() =>
            performance
              .getEntriesByType("resource")
              .filter((entry) =>
                /\/(?:packed-assets|question-bank|grading-bank|search-data)\//u.test(
                  new URL(entry.name).pathname,
                ),
              )
              .reduce(
                (sum, entry) =>
                  sum + (entry as PerformanceResourceTiming).encodedBodySize,
                0,
              ),
          );
          await page.getByRole("radio", { name: "One third" }).check();
          const submitted = performance.now();
          await page.locator("[data-bank-review]").click();
          await page.locator("[data-bank-submit]").click();
          await page
            .locator("[data-gr-summary]")
            .getByRole("button", { name: /Two fractions/u })
            .click();
          await page
            .getByRole("button", { name: "View answer and explanation" })
            .click();
          await page
            .locator("[data-gr-feedback]")
            .filter({ hasText: "Three sixths is larger" })
            .waitFor();
          const submitMs = performance.now() - submitted;
          assert(
            requests.every(
              (url) =>
                url.startsWith(target + "/") &&
                (mode === "ordinary" ||
                  !/^\/(?:question-bank|grading-bank|search-data)\//u.test(
                    new URL(url).pathname,
                  )),
            ),
          );
          const heap = (await cdp.send("Runtime.getHeapUsage")).usedSize;
          values.push({
            searchMs,
            detailMs,
            initialRequests,
            detailRequests,
            transferred,
            detailBytes,
            heap,
            submitMs,
          });
          await context.close();
        }
        const pct = (key: keyof (typeof values)[number], p: number) =>
          values.map((row) => row[key]).sort((a, b) => a - b)[
            Math.ceil(values.length * p) - 1
          ];
        console.log(
          JSON.stringify({
            mode,
            setting,
            samples: values,
            searchP50: pct("searchMs", 0.5),
            searchP95: pct("searchMs", 0.95),
            detailP50: pct("detailMs", 0.5),
            detailP95: pct("detailMs", 0.95),
            submitP50: pct("submitMs", 0.5),
            submitP95: pct("submitMs", 0.95),
            externalRequests: 0,
            errors: 0,
          }),
        );
      }
    }
    if (targetArgument) {
      const context = await browser.newContext();
      const page = await context.newPage();
      try {
        await page.goto(
          origin + "/en/search/?library=1&sq=two+fractions&s-kind=question",
        );
        const link = page
          .locator("[data-library-list]")
          .getByRole("link", { name: "Two fractions", exact: true });
        await link.waitFor();
        const next = await stagePacked(
          root,
          "readiness-live",
          assets,
          reviewDigits,
          packingOptions,
        );
        await activatePacked(root, next, [], shellFiles);
        const start = performance.now();
        await page.locator("[data-library-form] button[type=submit]").click();
        await link.waitFor({ state: "hidden" });
        await page
          .locator('[data-library-results][aria-busy="false"]')
          .waitFor({ state: "attached" });
        await page
          .locator("[data-library-status]")
          .filter({ hasText: /Reload/u })
          .waitFor();
        const detectionMs = performance.now() - start;
        const reloadStart = performance.now();
        await page.reload();
        await link.waitFor();
        console.log(
          JSON.stringify({
            releaseDetection: true,
            detectionMs,
            recoveryMs: performance.now() - reloadStart,
            previous: first.release,
            current: next.release,
            scope:
              "isolated live browser rejects a changed manifest then reloads the active release",
          }),
        );
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => ordinary.close(() => resolve()));
  }
}
