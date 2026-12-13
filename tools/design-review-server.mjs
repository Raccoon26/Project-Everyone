import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";
import { extname, resolve, sep } from "node:path";

export const reviewRoot = fileURLToPath(
  new URL("../apps/web/dist-review", import.meta.url),
);
const mime = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
};

export function createReviewServer() {
  return createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const path = resolve(
        reviewRoot,
        "." + url.pathname + (url.pathname.endsWith("/") ? "index.html" : ""),
      );
      const type = mime[extname(path)];
      if (!path.startsWith(reviewRoot + sep) || !type) {
        response.writeHead(404).end();
        return;
      }
      const body = await readFile(path);
      response
        .writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" })
        .end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const port = Number(process.argv[2]);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error("A loopback port from 1024 to 65535 is required");
  }
  createReviewServer().listen(port, "127.0.0.1");
}
