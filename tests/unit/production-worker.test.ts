import { expect, it } from "vitest";
import worker from "../../infrastructure/production-worker.ts";
import { projectCloudflareAccountId } from "../../tools/cloudflare-account.ts";
import { localD1 } from "../../tools/local-d1.ts";

it("keeps static access separate from disabled, unknown and wrong-account APIs", async () => {
  const local = localD1();
  const forwarded: string[] = [];
  const env = {
    DB: local.db,
    ASSETS: {
      async fetch(request: Request) {
        forwarded.push(new URL(request.url).pathname);
        return new Response("static fixture");
      },
    },
    CLOUDFLARE_ACCOUNT_ID: projectCloudflareAccountId,
    LOCALE_ENABLED: "1",
  };
  const request = (path: string) =>
    new Request("https://review.invalid" + path);
  try {
    expect(
      await (
        await worker.fetch(request("/en/"), {
          ...env,
          CLOUDFLARE_ACCOUNT_ID: "wrong",
        })
      ).text(),
    ).toBe("static fixture");
    expect(
      (await worker.fetch(request("/api/account/session"), env)).status,
    ).toBe(404);
    expect((await worker.fetch(request("/api/unknown"), env)).status).toBe(404);
    expect(
      (
        await worker.fetch(request("/api/locale-bootstrap"), {
          ...env,
          CLOUDFLARE_ACCOUNT_ID: "wrong",
        })
      ).status,
    ).toBe(404);
    const locale = request("/api/locale-bootstrap");
    Object.defineProperty(locale, "cf", {
      value: { country: "JP", ip: "fixture-secret" },
    });
    const result = await worker.fetch(locale, env);
    expect(result.headers.get("Cache-Control")).toContain("no-store");
    expect(await result.json()).toEqual({ country: "JP" });
    expect(forwarded).toEqual(["/en/"]);
  } finally {
    local.close();
  }
});
