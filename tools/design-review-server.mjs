import localeWorker from "../infrastructure/locale-bootstrap/worker.ts";
import { readFile, realpath } from "node:fs/promises";
import { createServer } from "node:http";
import { Readable } from "node:stream";
import { Buffer } from "node:buffer";
import { fileURLToPath, pathToFileURL } from "node:url";
import { extname, resolve, sep } from "node:path";
import { createAccountReview } from "./account-review.ts";
import { activePackedObjects } from "./packed-release.ts";

export const reviewRoot = fileURLToPath(
  new URL("../apps/web/dist-review", import.meta.url),
);
export const productRoot = fileURLToPath(
  new URL("../apps/web/dist", import.meta.url),
);
const fixtureRoot = fileURLToPath(
  new URL("../apps/web/dist-navigation-fixture", import.meta.url),
);
export const localePreviewRoot = fileURLToPath(
  new URL("../apps/web/dist-locale-preview", import.meta.url),
);
export const learningReviewRoot = fileURLToPath(
  new URL("../apps/web/dist-learning-review", import.meta.url),
);
export const questionReviewRoot = fileURLToPath(
  new URL("../apps/web/dist-question-review", import.meta.url),
);
export const gradingReviewRoot = fileURLToPath(
  new URL("../apps/web/dist-grading-review", import.meta.url),
);
const mime = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
  ".png": "image/png",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".wav": "audio/wav",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
};
const searchFile =
  /^\/search-data\/(catalog|[a-f0-9]{64}|pack-[a-f0-9]{24}-[a-f0-9]{24})\.json$/u;
const educationFile = /^\/education-data\/[a-f0-9]{64}\.json$/u;

function resolveAsset(root, input) {
  const pathname = new URL(input, "http://127.0.0.1").pathname;
  const parts = pathname
    .split("/")
    .slice(1)
    .filter(Boolean)
    .map(decodeURIComponent);
  if (
    parts.some(
      (part) =>
        part === "." ||
        part === ".." ||
        /[/\\?#]/u.test(part) ||
        Array.from(part).some((character) => character.charCodeAt(0) < 32),
    )
  )
    return null;
  const filename = extname(parts.at(-1) ?? "")
    ? parts
    : [...parts, "index.html"];
  const path = resolve(root, ...filename);
  return path.startsWith(root + sep) && Object.hasOwn(mime, extname(path))
    ? path
    : null;
}

export function createReviewServer(root = reviewRoot, packedRoot) {
  if (packedRoot && root !== gradingReviewRoot)
    throw new Error("Packed assets are limited to isolated grading review");
  const bankReview = root === questionReviewRoot || root === gradingReviewRoot;
  const noindex = root === learningReviewRoot || bankReview;
  const accountReview = root === gradingReviewRoot;
  const accounts = new Map();
  let packedSelection;
  const server = createServer(async (request, response) => {
    const requestPath = new URL(request.url ?? "/", "http://127.0.0.1")
      .pathname;
    if (
      packedRoot &&
      /^\/packed-assets\/(?:active\.json|objects\/[a-f0-9]{64}\.bin)$/u.test(
        requestPath,
      )
    ) {
      try {
        const workspace = await realpath(
          fileURLToPath(new URL("../", import.meta.url)),
        );
        const selected = await realpath(packedRoot);
        if (!selected.startsWith(workspace + sep))
          throw new Error("Invalid packed review root");
        const file = resolve(
          selected,
          requestPath.slice("/packed-assets/".length),
        );
        const active = await readFile(resolve(selected, "active.json"));
        const version = active.toString("utf8");
        if (packedSelection?.version !== version)
          packedSelection = {
            version,
            visible: activePackedObjects(selected, active),
          };
        const selection = packedSelection;
        let visible;
        try {
          visible = await selection.visible;
        } catch (error) {
          if (packedSelection === selection) packedSelection = undefined;
          throw error;
        }
        if (
          requestPath.includes("/objects/") &&
          !visible.has(requestPath.split("/").at(-1).slice(0, -4))
        )
          throw new Error("Inactive packed object");
        const checked = await realpath(file);
        if (!checked.startsWith(selected + sep))
          throw new Error("Invalid packed path");
        const body = requestPath.endsWith("active.json")
          ? active
          : await readFile(checked);
        if (!(await readFile(resolve(selected, "active.json"))).equals(active))
          throw new Error("Packed release changed during request");
        response
          .writeHead(200, {
            "Content-Type": requestPath.endsWith(".json")
              ? "application/json"
              : "application/octet-stream",
            "Content-Length": body.length,
            "Cache-Control": requestPath.endsWith("active.json")
              ? "no-store"
              : "public, max-age=31536000, immutable",
            "X-Robots-Tag": "noindex",
          })
          .end(body);
      } catch {
        response.writeHead(404).end();
      }
      return;
    }
    if (
      packedRoot &&
      /^\/(?:question-bank|grading-bank|search-data)\//u.test(requestPath)
    ) {
      response.writeHead(404).end();
      return;
    }
    if (accountReview && requestPath.startsWith("/api/account/")) {
      const authority = request.headers.host;
      try {
        if (
          !["127.0.0.1", "localhost"].some(
            (host) => authority === host + ":" + server.address().port,
          )
        ) {
          response.writeHead(421).end();
          return;
        }
        const origin = "http://" + authority;
        if (!accounts.has(origin))
          accounts.set(origin, createAccountReview(origin));
        const account = accounts.get(origin);
        const output = await account(
          new globalThis.Request(origin + request.url, {
            method: request.method,
            headers: request.headers,
            ...(request.method === "POST"
              ? { body: Readable.toWeb(request), duplex: "half" }
              : {}),
          }),
        );
        const headers = Object.fromEntries(output.headers);
        delete headers["set-cookie"];
        const cookies = output.headers.getSetCookie();
        if (cookies.length) headers["set-cookie"] = cookies;
        response
          .writeHead(output.status, headers)
          .end(new Uint8Array(await output.arrayBuffer()));
      } catch {
        response.writeHead(400, { "Cache-Control": "no-store" }).end();
      }
      return;
    }
    if (
      requestPath === "/api/locale-bootstrap" &&
      (root === productRoot || root === localePreviewRoot)
    ) {
      const local = new globalThis.Request(
        "http://127.0.0.1/api/locale-bootstrap",
        { method: request.method },
      );
      const output = localeWorker.fetch(
        Object.assign(local, {
          cf: { country: process.env.LOCALE_MOCK_COUNTRY },
        }),
      );
      response
        .writeHead(output.status, Object.fromEntries(output.headers))
        .end(await output.text());
      return;
    }
    try {
      const path = resolveAsset(root, request.url ?? "/");
      if (
        !path ||
        (extname(path) === ".json" &&
          !searchFile.test(requestPath) &&
          !educationFile.test(requestPath) &&
          !(
            root === gradingReviewRoot &&
            /^\/print-data\/(?:catalog|[1-9]\d*)\.json$/u.test(requestPath)
          ) &&
          !/^\/offline-(?:catalog\.json|packs\/[0-9a-f]{24}\.json)$/u.test(
            requestPath,
          ) &&
          !(noindex && requestPath === "/learning-media/manifest.json") &&
          !(
            bankReview &&
            /^\/question-bank\/(?:catalog|pages\/[0-9]+)\.json$/u.test(
              requestPath,
            )
          ) &&
          !(
            root === gradingReviewRoot &&
            /^\/grading-bank\/(?:hints|models)\/[1-9]\d*\.json$/u.test(
              requestPath,
            )
          ) &&
          !(
            root === gradingReviewRoot &&
            /^\/knowledge-data\/(?:manifest|(?:part|directory)-(?:0|[1-9]\d*))\.json$/u.test(
              requestPath,
            )
          ))
      )
        throw new Error("Static path unavailable");
      const readStart = performance.now();
      const originalBody = await readFile(path);
      const body =
        packedRoot && extname(path) === ".html"
          ? Buffer.from(
              originalBody
                .toString("utf8")
                .replace(
                  "</head>",
                  '<meta name="pe-packed-test" content="enabled"></head>',
                ),
            )
          : originalBody;
      const readMs = performance.now() - readStart;
      const headers = {
        "Content-Type": mime[extname(path)],
        "Cache-Control":
          educationFile.test(requestPath) ||
          (searchFile.test(requestPath) &&
            requestPath !== "/search-data/catalog.json")
            ? "public, max-age=31536000, immutable"
            : request.headers["x-pe-offline-static"] === "1"
              ? "public, max-age=0"
              : "no-store",
        "X-Content-Type-Options": "nosniff",
        ...(bankReview
          ? { "Server-Timing": "read;dur=" + readMs.toFixed(3) }
          : {}),
        ...(noindex ? { "X-Robots-Tag": "noindex" } : {}),
      };
      if (extname(path) === ".wav") {
        headers["Accept-Ranges"] = "bytes";
        const range = request.headers.range;
        if (range) {
          const match = /^bytes=(\d+)-(\d*)$/.exec(range);
          const start = match ? Number(match[1]) : NaN;
          const end =
            match && match[2]
              ? Math.min(Number(match[2]), body.length - 1)
              : body.length - 1;
          if (
            !Number.isSafeInteger(start) ||
            !Number.isSafeInteger(end) ||
            start > end
          ) {
            response
              .writeHead(416, {
                ...headers,
                "Content-Range": `bytes */${body.length}`,
              })
              .end();
            return;
          }
          response
            .writeHead(206, {
              ...headers,
              "Content-Range": `bytes ${start}-${end}/${body.length}`,
              "Content-Length": end - start + 1,
            })
            .end(body.subarray(start, end + 1));
          return;
        }
      }
      response
        .writeHead(200, { ...headers, "Content-Length": body.length })
        .end(body);
    } catch {
      const segment = requestPath.split("/")[1] ?? "";
      const localError = /^[a-z]{2,3}(?:-[a-z]{4})?$/.test(segment)
        ? await readFile(resolve(root, segment, "404.html")).catch(
            () => undefined,
          )
        : undefined;
      const body =
        localError ??
        (await readFile(resolve(root, "404.html")).catch(() => "404"));
      response
        .writeHead(404, {
          "Content-Type": mime[".html"],
          "Cache-Control": "no-store",
        })
        .end(body);
    }
  });
  server.on("close", () => {
    for (const account of accounts.values()) account.close();
  });
  return server;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const port = Number(process.argv[2]);
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw new Error("A loopback port from 1024 to 65535 is required");
  const mode = process.argv[3] ?? "review";
  const root = {
    review: reviewRoot,
    product: productRoot,
    fixture: fixtureRoot,
    locales: localePreviewRoot,
    learning: learningReviewRoot,
    questions: questionReviewRoot,
    grading: gradingReviewRoot,
  }[mode];
  if (typeof root !== "string") throw new Error("Unknown static server mode");
  createReviewServer(root).listen(port, "127.0.0.1");
}
