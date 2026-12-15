import { decode, object, readText } from "./http.ts";

export type Identity = {
  issuer: string;
  subject: string;
  authenticatedAt?: number;
};

export type CodeExchange = {
  code: string;
  redirect: string;
  verifier: string;
  nonce: string;
};

export interface IdentityProvider {
  authorization(parameters: URLSearchParams): URL;
  exchange(input: CodeExchange): Promise<Identity>;
}

type PublicKey = JsonWebKey & { kid: string; alg?: string; use?: string };
type Provider = {
  issuer: string;
  issuerAliases?: string[];
  authorization: string;
  token: string;
  keys: string;
  clientId: string;
  clientSecret?: string;
};

export function googleProvider(
  clientId: string,
  clientSecret: string,
  request: typeof fetch = fetch,
) {
  if (
    !/^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/u.test(clientId) ||
    !clientSecret
  )
    throw new Error("Google OAuth client is unavailable");
  return oidcProvider(
    {
      issuer: "https://accounts.google.com",
      issuerAliases: ["accounts.google.com"],
      authorization: "https://accounts.google.com/o/oauth2/v2/auth",
      token: "https://oauth2.googleapis.com/token",
      keys: "https://www.googleapis.com/oauth2/v3/certs",
      clientId,
      clientSecret,
    },
    request,
  );
}

export function oidcProvider(
  config: Provider,
  request: typeof fetch = fetch,
  now = Date.now,
): IdentityProvider {
  let keys: PublicKey[] = [];
  let expires = 0;
  let nextRefresh = 0;
  let refreshing: Promise<void> | undefined;
  async function refresh() {
    const response = await request(config.keys, {
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error("Provider key response failed");
    const data = object(JSON.parse(await readText(response, 64 * 1024)));
    if (!Array.isArray(data.keys) || data.keys.length > 32)
      throw new Error("Invalid key set");
    keys = data.keys.filter((entry: unknown): entry is PublicKey => {
      if (!entry || typeof entry !== "object") return false;
      const key = object(entry);
      return (
        key.kty === "RSA" &&
        typeof key.kid === "string" &&
        typeof key.n === "string" &&
        decode(key.n).byteLength >= 256 &&
        typeof key.e === "string" &&
        (key.alg === undefined || key.alg === "RS256") &&
        (key.use === undefined || key.use === "sig")
      );
    });
    const age = Number(
      response.headers.get("cache-control")?.match(/\bmax-age=(\d+)/u)?.[1] ??
        300,
    );
    expires = now() + Math.min(3600, age) * 1000;
  }
  async function keyFor(kid: string) {
    if (now() < expires) {
      const key = keys.find((entry) => entry.kid === kid);
      if (key) return key;
    }
    if (now() >= expires || now() >= nextRefresh) {
      if (!refreshing) {
        nextRefresh = now() + 60_000;
        refreshing = refresh().finally(() => {
          refreshing = undefined;
        });
      }
      await refreshing;
    }
    const key = keys.find((entry) => entry.kid === kid);
    if (!key) throw new Error("Signing key unavailable");
    return key;
  }

  return {
    authorization(parameters) {
      const url = new URL(config.authorization);
      url.search = parameters.toString();
      url.searchParams.set("client_id", config.clientId);
      return url;
    },
    async exchange({ code, redirect, verifier, nonce }) {
      const form = new URLSearchParams({
        client_id: config.clientId,
        code,
        redirect_uri: redirect,
        code_verifier: verifier,
        grant_type: "authorization_code",
      });
      if (config.clientSecret) form.set("client_secret", config.clientSecret);
      const response = await request(config.token, {
        method: "POST",
        body: form,
        redirect: "error",
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error("Provider token response failed");
      const { id_token: idToken } = object(
        JSON.parse(await readText(response, 32 * 1024)),
      );
      if (typeof idToken !== "string" || idToken.length > 8192)
        throw new Error("Invalid identity token");
      const [header, payload, signature, extra] = idToken.split(".");
      if (!header || !payload || !signature || extra !== undefined)
        throw new Error("Invalid identity token");
      const decoder = new TextDecoder("utf-8", { fatal: true });
      const metadata = object(JSON.parse(decoder.decode(decode(header))));
      if (
        metadata.alg !== "RS256" ||
        typeof metadata.kid !== "string" ||
        metadata.kid.length > 128 ||
        metadata.crit !== undefined
      )
        throw new Error("Invalid signing algorithm");
      const key = await crypto.subtle.importKey(
        "jwk",
        await keyFor(metadata.kid),
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        false,
        ["verify"],
      );
      const verified = await crypto.subtle.verify(
        "RSASSA-PKCS1-v1_5",
        key,
        decode(signature),
        new TextEncoder().encode(header + "." + payload),
      );
      if (!verified) throw new Error("Identity signature failed");
      const claims = object(JSON.parse(decoder.decode(decode(payload))));
      const time = Math.floor(now() / 1000);
      if (
        (claims.iss !== config.issuer &&
          !config.issuerAliases?.includes(String(claims.iss))) ||
        claims.aud !== config.clientId ||
        (claims.azp !== undefined && claims.azp !== config.clientId) ||
        claims.nonce !== nonce ||
        typeof claims.sub !== "string" ||
        !/^[\x21-\x7e]{1,255}$/u.test(claims.sub) ||
        typeof claims.exp !== "number" ||
        !Number.isSafeInteger(claims.exp) ||
        claims.exp <= time ||
        typeof claims.iat !== "number" ||
        !Number.isSafeInteger(claims.iat) ||
        claims.iat > time + 30 ||
        claims.iat < time - 600 ||
        (claims.nbf !== undefined &&
          (typeof claims.nbf !== "number" ||
            !Number.isSafeInteger(claims.nbf) ||
            claims.nbf > time + 30))
      )
        throw new Error("Identity claims failed");
      const authTime = claims.auth_time;
      return {
        issuer: config.issuer,
        subject: claims.sub,
        ...(typeof authTime === "number" &&
        Number.isSafeInteger(authTime) &&
        authTime > 0 &&
        authTime <= time + 30
          ? { authenticatedAt: authTime * 1000 }
          : {}),
      };
    },
  };
}
