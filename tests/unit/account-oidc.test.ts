import { beforeAll, describe, expect, it } from "vitest";
import { encode } from "../../infrastructure/account/http.ts";
import { googleProvider } from "../../infrastructure/account/oidc.ts";

const client = "review-example.apps.googleusercontent.com";
const clock = Math.floor(Date.now() / 1000);
const issuer = "https://accounts.google.com";
const exchange = {
  redirect: "https://review.example/api/account/callback",
  code: "review-code",
  verifier: "a".repeat(43),
  nonce: "review-nonce",
};
let keys: CryptoKeyPair;
beforeAll(async () => {
  keys = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
});

async function build(claims: object = {}) {
  const data = {
    iss: issuer,
    aud: client,
    sub: "provider-stable-subject",
    nonce: exchange.nonce,
    iat: clock,
    exp: clock + 60,
    auth_time: clock,
    ...claims,
  };
  const encoder = new TextEncoder();
  const json = (value: object) => encode(encoder.encode(JSON.stringify(value)));
  const payload = json({ alg: "RS256", kid: "review-key" }) + "." + json(data);
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    keys.privateKey,
    encoder.encode(payload),
  );
  const key = await crypto.subtle.exportKey("jwk", keys.publicKey);
  const urls: string[] = [];
  const provider = googleProvider(client, "review-only", async (url, init) => {
    urls.push(String(url));
    if (url === "https://oauth2.googleapis.com/token") {
      expect(init?.redirect).toBe("manual");
      expect(new Headers(init?.headers).get("Content-Type")).toBe(
        "application/x-www-form-urlencoded",
      );
      expect(init?.body).toBeInstanceOf(URLSearchParams);
      const form = init?.body as URLSearchParams;
      expect(form.get("redirect_uri")).toBe(exchange.redirect);
      expect(form.get("code_verifier")).toBe(exchange.verifier);
      expect(form.get("grant_type")).toBe("authorization_code");
      expect(form.get("client_id")).toBe(client);
      return Response.json({
        id_token: payload + "." + encode(new Uint8Array(signature)),
      });
    }
    expect(url).toBe("https://www.googleapis.com/oauth2/v3/certs");
    return Response.json(
      { keys: [{ ...key, kid: "review-key", alg: "RS256", use: "sig" }] },
      { headers: { "Cache-Control": "public, max-age=1800" } },
    );
  });
  return { provider, urls };
}

describe("Google identity provider adapter with signed review tokens", () => {
  it("pins the provider endpoints, validates signature and issuer, and ignores extra profile data", async () => {
    const { provider, urls } = await build({
      iss: "accounts.google.com",
      email: "review@example.invalid",
    });
    expect(
      provider.authorization(new URLSearchParams({ scope: "openid" })).origin,
    ).toBe(issuer);
    await expect(provider.exchange(exchange)).resolves.toEqual({
      issuer,
      subject: "provider-stable-subject",
      authenticatedAt: clock * 1000,
    });
    await provider.exchange(exchange);
    expect(urls).toEqual([
      "https://oauth2.googleapis.com/token",
      "https://www.googleapis.com/oauth2/v3/certs",
      "https://oauth2.googleapis.com/token",
    ]);
  });

  it.each([
    { aud: "different-client" },
    { azp: "different-client" },
    { iss: "https://untrusted.example" },
    { nonce: "unrelated-flow" },
    { sub: "" },
    { exp: clock - 10 },
    { iat: clock + 120 },
  ])(
    "rejects signed tokens with invalid required claims %o",
    async (claims) => {
      const { provider } = await build(claims);
      await expect(provider.exchange(exchange)).rejects.toThrow(
        "Identity claims failed",
      );
    },
  );

  it("omits fresh proof when the provider supplies no authentication time", async () => {
    const { provider } = await build({ auth_time: undefined });
    expect(await provider.exchange(exchange)).not.toHaveProperty(
      "authenticatedAt",
    );
  });
  it.each([
    ["invalid_grant", "invalid_grant"],
    ["invalid_client", "invalid_client"],
    ["redirect_uri_mismatch", "redirect_uri_mismatch"],
    ["arbitrary-sensitive-value", "other_provider_error"],
  ])(
    "reduces provider errors to safe categories (%s)",
    async (error, reason) => {
      const provider = googleProvider(client, "review-only", async () =>
        Response.json(
          { error, error_description: "do not retain" },
          { status: 400 },
        ),
      );
      await expect(provider.exchange(exchange)).rejects.toMatchObject({
        stage: "token_exchange_failed",
        reason,
        status: 400,
      });
    },
  );
  it("rejects a missing verifier before any network request", async () => {
    const provider = googleProvider(client, "review-only", async () => {
      throw new Error("unexpected request");
    });
    await expect(
      provider.exchange({ ...exchange, verifier: "" }),
    ).rejects.toMatchObject({
      stage: "pkce_exchange_failed",
      reason: "invalid_verifier",
    });
    await expect(
      provider.exchange({
        ...exchange,
        redirect: "http://review.example/callback",
      }),
    ).rejects.toMatchObject({
      stage: "token_exchange_failed",
      reason: "invalid_redirect_uri",
    });
    await expect(provider.exchange(exchange)).rejects.toMatchObject({
      stage: "token_exchange_failed",
      reason: "provider_network",
    });
  });
  it("rejects token endpoint redirects without making a second request", async () => {
    let calls = 0;
    const provider = googleProvider(
      client,
      "review-only",
      async (_url, init) => {
        calls++;
        expect(init?.redirect).toBe("manual");
        return new Response(null, {
          status: 307,
          headers: { Location: "https://untrusted.example/" },
        });
      },
    );
    await expect(provider.exchange(exchange)).rejects.toMatchObject({
      stage: "token_exchange_failed",
      status: 307,
    });
    expect(calls).toBe(1);
  });
  it.each(["network", "redirect"])(
    "fails closed on key retrieval %s",
    async (kind) => {
      const configured = googleProvider(
        client,
        "review-only",
        async (url, init) => {
          if (url === "https://www.googleapis.com/oauth2/v3/certs") {
            expect(init?.redirect).toBe("manual");
            if (kind === "network")
              throw Error("synthetic key network failure");
            return new Response(null, {
              status: 302,
              headers: { Location: "https://untrusted.example/" },
            });
          }
          // Construct a bounded token response with a parseable signing header.
          expect(init?.redirect).toBe("manual");
          const header = encode(
            new TextEncoder().encode(
              JSON.stringify({ alg: "RS256", kid: "review-key" }),
            ),
          );
          return Response.json({ id_token: header + ".YQ.YQ" });
        },
      );
      await expect(configured.exchange(exchange)).rejects.toMatchObject({
        stage: "id_token_validation_failed",
        reason: "signing_key_unavailable",
      });
    },
  );
});
