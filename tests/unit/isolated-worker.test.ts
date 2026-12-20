import { expect, it } from "vitest";
import worker from "../../infrastructure/isolated-worker.ts";
import { digest, token } from "../../infrastructure/account/http.ts";
import { projectCloudflareAccountId } from "../../tools/cloudflare-account.ts";
import { localD1 } from "../../tools/local-d1.ts";

const origin = "https://isolated-review.invalid";

it("denies static assets, alternate origins, missing or expired authorization before any binding access", async () => {
  const local = localD1();
  const authorization = "Basic " + btoa("review:" + token());
  const paths: string[] = [];
  const env = {
    DB: local.db,
    ASSETS: {
      async fetch(request: Request) {
        paths.push(new URL(request.url).pathname);
        return new Response("private synthetic asset");
      },
    },
    CLOUDFLARE_ACCOUNT_ID: projectCloudflareAccountId,
    PUBLIC_ORIGIN: origin,
    ISOLATION_ACCESS_DIGEST: await digest(authorization),
    ISOLATION_EXPIRES: String(Date.now() + 60_000),
  };
  const request = (path: string, auth?: string, target = origin) =>
    new Request(target + path, {
      headers: auth ? { Authorization: auth } : {},
    });
  try {
    for (const path of [
      "/",
      "/en/",
      "/_astro/client.js",
      "/service-worker.js",
      "/packed-assets/active.json",
      "/api/account/session",
    ]) {
      const denied = await worker.fetch(request(path), env);
      expect(denied.status).toBe(401);
      expect(denied.headers.get("Cache-Control")).toBe("private, no-store");
    }
    expect(
      (await worker.fetch(request("/", "Basic " + btoa("wrong:wrong")), env))
        .status,
    ).toBe(401);
    expect(
      (
        await worker.fetch(
          request("/", authorization, "https://alternate.invalid"),
          env,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await worker.fetch(request("/", authorization), {
          ...env,
          CLOUDFLARE_ACCOUNT_ID: "wrong",
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await worker.fetch(request("/", authorization), {
          ...env,
          ISOLATION_EXPIRES: "0",
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await worker.fetch(request("/", authorization), {
          ...env,
          ISOLATION_ACCESS_DIGEST: undefined,
        })
      ).status,
    ).toBe(404);
    expect(paths).toEqual([]);
    const granted = await worker.fetch(request("/en/", authorization), env);
    expect(await granted.text()).toBe("private synthetic asset");
    expect(granted.headers.get("Cache-Control")).toBe("private, no-store");
    expect(paths).toEqual(["/en/"]);
    const browserSecret = token();
    const browserEnv = { ...env, ISOLATION_BROWSER_ACCESS: browserSecret };
    const bootstrap = await worker.fetch(
      request("/api/isolation/access", authorization),
      browserEnv,
    );
    expect(bootstrap.status).toBe(303);
    expect(bootstrap.headers.get("location")).toBe(origin + "/en/login/");
    expect(bootstrap.headers.getSetCookie()).toHaveLength(1);
    const isolatedCookie = bootstrap.headers.getSetCookie()[0]!.split(";")[0]!;
    expect(isolatedCookie).toBe("__Host-pe-isolation=" + browserSecret);
    expect(bootstrap.headers.getSetCookie()[0]).toContain(
      "HttpOnly; Secure; SameSite=Lax",
    );
    const fromBrowser = (cookie: string) =>
      new Request(origin + "/en/", { headers: { cookie } });
    expect(
      (await worker.fetch(fromBrowser(isolatedCookie), browserEnv)).status,
    ).toBe(200);
    expect(
      (
        await worker.fetch(
          fromBrowser(isolatedCookie + "; " + isolatedCookie),
          browserEnv,
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await worker.fetch(fromBrowser(isolatedCookie), {
          ...browserEnv,
          ISOLATION_EXPIRES: "0",
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await worker.fetch(request("/", authorization), {
          ...env,
          SYNC_ENABLED: "1",
        })
      ).status,
    ).toBe(404);
    expect(
      (await worker.fetch(request("/api/account/session", authorization), env))
        .status,
    ).toBe(404);
    const synthetic = { ...env, ISOLATION_SYNTHETIC_SYNC: "1" };
    expect(
      (
        await worker.fetch(
          request("/api/account/start", authorization),
          synthetic,
        )
      ).status,
    ).toBe(404);
    expect(
      await (
        await worker.fetch(
          request("/api/account/session", authorization),
          synthetic,
        )
      ).json(),
    ).toEqual({ account: null });
  } finally {
    local.close();
  }
});
