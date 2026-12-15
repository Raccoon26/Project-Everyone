import { beforeAll, describe, expect, it } from "vitest";
import { encode } from "../../infrastructure/account/http.ts";
import { googleProvider } from "../../infrastructure/account/oidc.ts";

const client = "review-example.apps.googleusercontent.com";
const clock = Math.floor(Date.now() / 1000);
const issuer = "https://accounts.google.com";
const exchange = {
  redirect: "https://review.example/api/account/callback",
  code: "review-code",
  verifier: "review-verifier",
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
      expect(init?.redirect).toBe("error");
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
});
