import assert from "node:assert/strict";
import { realpath } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { chromium } from "@playwright/test";
import {
  createReviewServer,
  gradingReviewRoot,
} from "./design-review-server.mjs";

const root = await realpath(resolve(process.argv[2] ?? ""));
const workspace = await realpath(resolve("."));
assert(
  root.startsWith(workspace + sep),
  "Use an isolated packed candidate in the repository",
);
const server = createReviewServer(gradingReviewRoot, root);
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;
const url = origin + "/en/search/?library=1&sq=two+fractions&s-kind=question";
const browser = await chromium.launch({
  args: ["--disable-background-networking", "--disable-crashpad"],
});
try {
  for (let repeat = 0; repeat < 3; repeat++) {
    const context = await browser.newContext();
    const requests = [];
    const page = await context.newPage();
    page.on("request", (request) => requests.push(request.url()));
    const measure = async (phase) => {
      const start = performance.now();
      if (phase === "cold") await page.goto(url);
      else await page.reload();
      await page
        .locator("[data-library-list]")
        .getByRole("link", { name: "Two fractions", exact: true })
        .waitFor();
      const metrics = await page.evaluate(() => {
        const resources = performance
          .getEntriesByType("resource")
          .filter((entry) =>
            new URL(entry.name).pathname.startsWith("/packed-assets/"),
          );
        const objects = resources.filter(
          (entry) => !entry.name.endsWith("/active.json"),
        );
        const pointers = resources.filter((entry) =>
          entry.name.endsWith("/active.json"),
        );
        return {
          objects: objects.length,
          localCacheHits: objects.filter(
            (entry) => entry.encodedBodySize > 0 && entry.transferSize === 0,
          ).length,
          wireBytes: resources.reduce(
            (sum, entry) => sum + entry.transferSize,
            0,
          ),
          pointerRequests: pointers.length,
          pointerNetwork: pointers.filter((entry) => entry.transferSize > 0)
            .length,
        };
      });
      assert(
        metrics.pointerNetwork > 0,
        "The active pointer must be fetched from the test origin",
      );
      console.log(
        JSON.stringify({
          repeat,
          phase,
          readyMs: performance.now() - start,
          ...metrics,
        }),
      );
    };
    try {
      await measure("cold");
      await measure("warm");
      assert(requests.every((value) => value.startsWith(origin + "/")));
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
}
