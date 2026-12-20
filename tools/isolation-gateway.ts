import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { Buffer } from "node:buffer";
import type { AddressInfo } from "node:net";
import type { RequestKind, reserveRemoteRun } from "./isolation-budget.ts";

export type RemoteRun = ReturnType<typeof reserveRemoteRun>;

export async function budgetedFetch(
  run: RemoteRun,
  origin: string,
  path: string,
  kind: RequestKind,
  init: RequestInit = {},
  transport: typeof fetch = fetch,
) {
  const url = new URL(path, origin);
  if (!path.startsWith("/") || url.origin !== origin)
    throw Error("Unexpected upstream path");
  const seq = run.attempt(kind);
  let result: Response;
  try {
    result = await transport(url, {
      ...init,
      redirect: "manual",
      signal: AbortSignal.timeout(20000),
    });
  } catch (error) {
    run.complete(seq, "network-error");
    throw error;
  }
  const reads = Number(result.headers.get("X-PE-D1-Reads") ?? 0),
    writes = Number(result.headers.get("X-PE-D1-Writes") ?? 0);
  if (!run.complete(seq, String(result.status), reads, writes))
    throw Error("Isolation D1 reservation exceeded");
  return result;
}

// Browser traffic terminates on a dedicated loopback origin. Each upstream
// HTTP attempt, including redirects and service-worker network requests, passes
// through the same durable pre-admission gate; no credentials enter the browser.
export async function createIsolationGateway(
  run: RemoteRun,
  upstream: string,
  authorization: string,
  transport: typeof fetch = fetch,
) {
  let local = "",
    requests = 0,
    bytes = 0,
    errors = 0;
  const kinds = new Map<RequestKind, number>();
  const server = createServer(
    async (request: IncomingMessage, response: ServerResponse) => {
      try {
        if (
          !local ||
          request.headers.host !== new URL(local).host ||
          !request.url?.startsWith("/") ||
          !["GET", "HEAD", "POST"].includes(request.method ?? "")
        )
          throw Error("Unexpected gateway request");
        const path = new URL(request.url, local);
        if (path.origin !== local) throw Error("Unexpected gateway path");
        const headers = new Headers({ Authorization: authorization });
        for (const name of [
          "accept",
          "content-type",
          "cookie",
          "x-account-csrf",
          "x-account-target",
          "if-none-match",
          "if-modified-since",
          "x-pe-offline-static",
        ]) {
          const value = request.headers[name];
          if (typeof value === "string") headers.set(name, value);
        }
        const browserOrigin = request.headers.origin;
        if (browserOrigin) {
          if (browserOrigin !== local) throw Error("Foreign browser origin");
          headers.set("Origin", upstream);
        }
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of request) {
          size += chunk.length;
          if (size > 1024 * 1024) throw Error("Gateway body limit exceeded");
          chunks.push(chunk);
        }
        const kind: RequestKind = path.pathname.startsWith("/api/")
          ? "api"
          : request.headers["sec-fetch-dest"] === "serviceworker" ||
              request.headers["x-pe-offline-static"] === "1"
            ? "service-worker"
            : request.headers["sec-fetch-mode"] === "navigate"
              ? "navigation"
              : "subresource";
        requests++;
        kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
        const upstreamResult = await budgetedFetch(
          run,
          upstream,
          path.pathname + path.search,
          kind,
          {
            method: request.method,
            headers,
            ...(size ? { body: Buffer.concat(chunks) } : {}),
          },
          transport,
        );
        const location = upstreamResult.headers.get("Location");
        const body = Buffer.from(await upstreamResult.arrayBuffer());
        bytes += body.length;
        const outHeaders: Record<string, string | string[]> = {};
        upstreamResult.headers.forEach((value, key) => {
          if (
            ![
              "transfer-encoding",
              "content-encoding",
              "content-length",
              "location",
              "set-cookie",
              "connection",
            ].includes(key)
          )
            outHeaders[key] = value;
        });
        if (location) {
          const destination = new URL(
            location,
            upstream + path.pathname + path.search,
          );
          if (destination.origin !== upstream)
            throw Error("Cross-origin redirect refused");
          outHeaders.Location =
            destination.pathname + destination.search + destination.hash;
        }
        const cookies = upstreamResult.headers.getSetCookie();
        if (cookies.length) outHeaders["Set-Cookie"] = cookies;
        outHeaders["Content-Length"] = String(body.length);
        response.writeHead(upstreamResult.status, outHeaders);
        response.end(body);
      } catch {
        errors++;
        if (!response.headersSent)
          response.writeHead(503, { "Cache-Control": "no-store" });
        response.end("Isolated request stopped");
      }
    },
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  local = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  return {
    origin: local,
    stats: () => ({
      requests,
      bytes,
      errors,
      kinds: Object.fromEntries(kinds),
    }),
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}
