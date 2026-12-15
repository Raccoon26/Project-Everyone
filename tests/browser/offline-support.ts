import { expect, type Page } from "@playwright/test";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";

export async function reviewProxy(
  baseURL: string,
  handle: (request: IncomingMessage, response: ServerResponse) => boolean,
) {
  const upstream = new URL(baseURL);
  const server = createServer(async (request, response) => {
    try {
      if (handle(request, response)) return;
      const target = new URL(request.url!, upstream);
      if (target.origin !== upstream.origin) {
        response.writeHead(400).end();
        return;
      }
      const original = await fetch(target, {
        headers:
          request.headers["x-pe-offline-static"] === "1"
            ? { "X-PE-Offline-Static": "1" }
            : {},
      });
      response.writeHead(original.status, {
        "Content-Type":
          original.headers.get("Content-Type") ?? "application/octet-stream",
        "Cache-Control": original.headers.get("Cache-Control") ?? "no-store",
      });
      response.end(Buffer.from(await original.arrayBuffer()));
    } catch {
      if (!response.headersSent) response.writeHead(502);
      response.end();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("No test loopback address");
  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: () => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

export async function readyOffline(page: Page, path = "/en/offline/") {
  await page.goto(path);
  await expect(page.locator("[data-offline-check]")).toBeEnabled({
    timeout: 15_000,
  });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
}
