import { decode, object, readText } from "./http.ts";
import type {
  CallbackReason,
  CallbackReporter,
  CallbackStage,
} from "./diagnostics.ts";

export class OidcFailure extends Error {
  readonly stage: CallbackStage;
  readonly reason: CallbackReason;
  readonly status?: number;
  constructor(
    stage: CallbackStage,
    reason: CallbackReason,
    message: string,
    status?: number,
  ) {
    super(message);
    this.stage = stage;
    this.reason = reason;
    this.status = status;
  }
}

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
  report?: CallbackReporter;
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
  let imported = new Map<PublicKey, CryptoKey>();
  let expires = 0;
  let nextRefresh = 0;
  async function refresh() {
    const response = await request(config.keys, {
      // Older Workers compatibility dates reject redirect:"error" before I/O.
      // Manual mode never follows the redirect; the non-2xx check below rejects it.
      redirect: "manual",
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
    imported = new Map();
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
      nextRefresh = now() + 60_000;
      // Workers cannot await another request's pending I/O. Share only a
      // completed JWKS and resolved verification keys, never a refresh promise.
      await refresh();
    }
    const key = keys.find((entry) => entry.kid === kid);
    if (!key) throw new Error("Signing key unavailable");
    return key;
  }

  async function verificationKey(jwk: PublicKey) {
    const existing = imported.get(jwk);
    if (existing) return existing;
    const key = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    if (keys.includes(jwk)) imported.set(jwk, key);
    return key;
  }

  return {
    authorization(parameters) {
      const url = new URL(config.authorization);
      url.search = parameters.toString();
      url.searchParams.set("client_id", config.clientId);
      return url;
    },
    async exchange({ code, redirect, verifier, nonce, report }) {
      if (!/^[A-Za-z0-9._~-]{43,128}$/u.test(verifier))
        throw new OidcFailure(
          "pkce_exchange_failed",
          "invalid_verifier",
          "Invalid PKCE verifier",
        );
      const redirectUrl = new URL(redirect);
      // Loopback is reserved for the local review provider. Google requires HTTPS here.
      if (
        redirectUrl.username ||
        redirectUrl.password ||
        redirectUrl.search ||
        redirectUrl.hash ||
        (redirectUrl.protocol !== "https:" &&
          !(
            config.issuer !== "https://accounts.google.com" &&
            ["127.0.0.1", "localhost"].includes(redirectUrl.hostname)
          ))
      )
        throw new OidcFailure(
          "token_exchange_failed",
          "invalid_redirect_uri",
          "Invalid redirect URI",
        );
      const form = new URLSearchParams({
        client_id: config.clientId,
        code,
        redirect_uri: redirect,
        code_verifier: verifier,
        grant_type: "authorization_code",
      });
      if (config.clientSecret) form.set("client_secret", config.clientSecret);
      let response: Response;
      try {
        response = await request(config.token, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: form,
          redirect: "manual",
          signal: AbortSignal.timeout(8000),
        });
      } catch {
        throw new OidcFailure(
          "token_exchange_failed",
          "provider_network",
          "Provider token request failed",
        );
      }
      if (!response.ok) {
        const allowed = [
          "invalid_grant",
          "invalid_client",
          "redirect_uri_mismatch",
          "invalid_request",
          "access_denied",
          "temporarily_unavailable",
        ] as const;
        let reason: CallbackReason = "other_provider_error";
        try {
          const error = object(
            JSON.parse(await readText(response, 4096)),
          ).error;
          const matching = allowed.find((value) => value === error);
          if (matching) reason = matching;
        } catch {
          /* Provider text is never recorded. */
        }
        throw new OidcFailure(
          "token_exchange_failed",
          reason,
          "Provider token response failed",
          response.status,
        );
      }
      await report?.("token_exchange_completed", undefined, response.status);
      let idToken: unknown;
      try {
        idToken = object(
          JSON.parse(await readText(response, 32 * 1024)),
        ).id_token;
      } catch {
        throw new OidcFailure(
          "id_token_validation_failed",
          "invalid_token_response",
          "Invalid token response",
        );
      }
      try {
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
        let signingKey: PublicKey;
        try {
          signingKey = await keyFor(metadata.kid);
        } catch {
          throw new OidcFailure(
            "id_token_validation_failed",
            "signing_key_unavailable",
            "Signing key unavailable",
          );
        }
        const key = await verificationKey(signingKey);
        const verified = await crypto.subtle.verify(
          "RSASSA-PKCS1-v1_5",
          key,
          decode(signature),
          new TextEncoder().encode(header + "." + payload),
        );
        if (!verified)
          throw new OidcFailure(
            "id_token_validation_failed",
            "invalid_signature",
            "Identity signature failed",
          );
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
          throw new OidcFailure(
            "id_token_validation_failed",
            "invalid_claims",
            "Identity claims failed",
          );
        const authTime = claims.auth_time;
        await report?.("id_token_validation_completed");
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
      } catch (error) {
        if (error instanceof OidcFailure) throw error;
        throw new OidcFailure(
          "id_token_validation_failed",
          "invalid_identity_token",
          "Invalid identity token",
        );
      }
    },
  };
}
