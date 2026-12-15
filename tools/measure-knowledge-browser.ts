import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";

export async function measureKnowledgeBrowser(
  assets: ReadonlyMap<string, Uint8Array>,
  manifestHash: string,
) {
  const root = new URL("../apps/web/dist-grading-review/", import.meta.url);
  const template = await readFile(
    new URL("en/knowledge/index.html", root),
    "utf8",
  );
  if (!template.includes('data-release="grading-review"'))
    throw new Error("Build the grading review before measuring the map");
  const html = template
    .replace('data-release="grading-review"', 'data-release="synthetic-scale"')
    .replace(
      /data-manifest-hash="[a-f0-9]{64}"/u,
      'data-manifest-hash="' + manifestHash + '"',
    );
  const server = createServer(async (request, response) => {
    try {
      const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
      const headers = {
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex",
        "X-Content-Type-Options": "nosniff",
      };
      if (path === "/en/knowledge/") {
        response
          .writeHead(200, {
            ...headers,
            "Content-Type": "text/html; charset=utf-8",
          })
          .end(html);
      } else if (
        /^\/knowledge-data\/(?:manifest|(?:directory|part)-(?:0|[1-9]\d*))\.json$/u.test(
          path,
        )
      ) {
        const data = assets.get(path.split("/").at(-1)!);
        if (!data) throw new Error("Missing scale asset");
        response
          .writeHead(200, { ...headers, "Content-Type": "application/json" })
          .end(data);
      } else if (/^\/_astro\/[a-zA-Z0-9._~-]+\.(?:js|css)$/u.test(path)) {
        const data = await readFile(new URL(path.slice(1), root));
        const type = path.endsWith(".css") ? "text/css" : "text/javascript";
        response.writeHead(200, { ...headers, "Content-Type": type }).end(data);
      } else response.writeHead(404).end();
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((done, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", done);
  });
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    const endpoint = server.address();
    if (!endpoint || typeof endpoint === "string")
      throw new Error("No loopback benchmark origin");
    const origin = "http://127.0.0.1:" + endpoint.port;
    browser = await chromium.launch();
    const page = await browser.newPage({
      viewport: { width: 390, height: 850 },
    });
    const downloads = new Set<string>();
    const external = new Set<string>();
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.origin !== origin) external.add(url.origin);
      else if (url.pathname.startsWith("/knowledge-data/"))
        downloads.add(url.pathname.split("/").at(-1)!);
    });
    const started = performance.now();
    await page.goto(origin + "/en/knowledge/?id=concept%3Asynthetic-63&rev=1", {
      waitUntil: "domcontentloaded",
    });
    await page
      .getByRole("heading", { name: "Synthetic 63", exact: true })
      .waitFor();
    const selection = performance.now() - started;
    await page.locator(".kn-columns a").first().waitFor();
    const rendered = performance.now() - started;
    const initialFiles = downloads.size;
    const hop = performance.now();
    await page
      .locator(".kn-columns")
      .getByRole("link", { name: "Synthetic 62", exact: true })
      .click();
    await page
      .getByRole("heading", { name: "Synthetic 62", exact: true })
      .waitFor();
    await page.locator(".kn-columns a").first().waitFor();
    const navigate = performance.now() - hop;
    const timing = await page.evaluate(() => ({
      firstContentfulPaint: performance.getEntriesByName(
        "first-contentful-paint",
      )[0]?.startTime,
      viewport: document.documentElement.clientWidth,
      layout: document.documentElement.scrollWidth,
    }));
    const cdp = await page.context().newCDPSession(page);
    const { usedSize } = await cdp.send("Runtime.getHeapUsage");
    if (timing.layout > timing.viewport || external.size)
      throw new Error("Map exceeded viewport or network boundary");
    return {
      firstContentfulPaintMs: timing.firstContentfulPaint,
      firstDetailMs: +selection.toFixed(2),
      firstMapMs: +rendered.toFixed(2),
      selectNeighborMs: +navigate.toFixed(2),
      browserHeapBytes: usedSize,
      initialDataFiles: initialFiles,
      dataFilesAfterSelect: downloads.size,
      dataBytes: [...downloads].reduce(
        (total, name) => total + (assets.get(name)?.length ?? 0),
        0,
      ),
      browser: browser.version(),
    };
  } finally {
    await browser?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}
