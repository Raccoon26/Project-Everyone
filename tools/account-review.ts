import { accountPath } from "../infrastructure/account/contracts.ts";
import {
  digest,
  encode,
  readText,
  token,
} from "../infrastructure/account/http.ts";
import { oidcProvider } from "../infrastructure/account/oidc.ts";
import { createAccountService } from "../infrastructure/account/service.ts";
import {
  d1Accounts,
  purgeClosedAccount,
} from "../infrastructure/sync/account-repository.ts";
import { syncApi } from "../infrastructure/sync/api.ts";
import { localD1 } from "./local-d1.ts";

export function createAccountReview(origin: string) {
  const { db, close } = localD1();
  const issuer = origin + accountPath + "review-provider";
  const clientId = "local-account-review";
  const pairs = crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const enc = new TextEncoder();
  const keyId = "account-review";
  const registrations = new Map<
    string,
    { params: URLSearchParams; expires: number; cohort: string }
  >();
  const codes = new Map<
    string,
    { params: URLSearchParams; expires: number; subject: string }
  >();
  const time = () => Math.floor(Date.now() / 1000);

  const transport: typeof fetch = async (input, init) => {
    if (input === issuer + "/keys") {
      const key = await crypto.subtle.exportKey("jwk", (await pairs).publicKey);
      return Response.json({
        keys: [{ ...key, kid: keyId, alg: "RS256", use: "sig" }],
      });
    }
    if (
      input !== issuer + "/token" ||
      init?.method !== "POST" ||
      !(init.body instanceof URLSearchParams)
    )
      return new Response(null, { status: 404 });
    const form = init.body;
    const code = form.get("code") ?? "";
    const verifier = form.get("code_verifier");
    const grant = codes.get(code);
    codes.delete(code);
    if (
      !grant ||
      !verifier ||
      grant.expires <= Date.now() ||
      form.get("client_id") !== clientId ||
      form.get("redirect_uri") !== grant.params.get("redirect_uri") ||
      form.get("grant_type") !== "authorization_code" ||
      (await digest(verifier)) !== grant.params.get("code_challenge")
    )
      return new Response(null, { status: 400 });
    const header = encode(
      enc.encode(JSON.stringify({ alg: "RS256", kid: keyId })),
    );
    const payload = encode(
      enc.encode(
        JSON.stringify({
          iss: issuer,
          aud: clientId,
          sub: grant.subject,
          nonce: grant.params.get("nonce"),
          iat: time(),
          auth_time: time(),
          exp: time() + 60,
        }),
      ),
    );
    const data = header + "." + payload;
    const signature = await crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5",
      (await pairs).privateKey,
      enc.encode(data),
    );
    return Response.json({
      id_token: data + "." + encode(new Uint8Array(signature)),
    });
  };

  const service = createAccountService(
    origin,
    oidcProvider(
      {
        issuer,
        clientId,
        authorization: issuer,
        token: issuer + "/token",
        keys: issuer + "/keys",
      },
      transport,
    ),
    { loopbackReview: true, store: d1Accounts(db), sync: syncApi(db) },
  );
  const headers = {
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex",
    "Content-Security-Policy":
      "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    "X-Content-Type-Options": "nosniff",
  };
  async function handle(request: Request) {
    const url = new URL(request.url);
    if (url.href.split("?")[0] !== issuer) {
      const result = await service(request);
      if (
        request.method === "POST" &&
        url.pathname === accountPath + "delete" &&
        result.ok
      )
        await purgeClosedAccount(db, Date.now());
      return result;
    }
    const cohort =
      /(?:^|;\s*)pe_review_cohort=([a-f0-9-]{36})(?:;|$)/u.exec(
        request.headers.get("cookie") ?? "",
      )?.[1] ?? "manual-review";
    if (request.method === "GET") {
      for (const [id, entry] of registrations)
        if (entry.expires <= Date.now()) registrations.delete(id);
      for (const [id, entry] of codes)
        if (entry.expires <= Date.now()) codes.delete(id);
      const params = url.searchParams;
      const expected = [
        params.get("state"),
        params.get("nonce"),
        params.get("code_challenge"),
      ];
      if (
        request.headers.get("sec-fetch-site") === "cross-site" ||
        params.get("client_id") !== clientId ||
        params.get("scope") !== "openid" ||
        params.get("redirect_uri") !== origin + accountPath + "callback" ||
        params.get("code_challenge_method") !== "S256" ||
        registrations.size >= 128 ||
        expected.some((entry) => !entry || !/^[A-Za-z0-9_-]{43}$/u.test(entry))
      )
        return new Response("Invalid review authorization", {
          status: 400,
          headers,
        });
      const id = token();
      registrations.set(id, { params, expires: Date.now() + 300_000, cohort });
      return new Response(
        '<!doctype html><html lang="en"><meta charset="utf-8"><title>Account review</title>' +
          '<meta name="viewport" content="width=device-width"><main><h1>Choose a review account</h1>' +
          '<p>These accounts contain synthetic identities.</p><form action="' +
          accountPath +
          'review-provider" method="post">' +
          '<input type="hidden" name="request" value="' +
          id +
          '">' +
          '<p><button name="subject" value="learner-a">Review account A</button></p>' +
          '<p><button name="subject" value="learner-b">Review account B</button></p>' +
          '<p><button name="subject" value="cancel">Cancel sign-in</button></p></form></main></html>',
        {
          headers: {
            ...headers,
            "Referrer-Policy": "origin",
            "Content-Type": "text/html; charset=utf-8",
          },
        },
      );
    }
    if (request.method === "POST" && request.headers.get("origin") === origin) {
      const form = new URLSearchParams(
        await readText(request, 2048).catch(() => ""),
      );
      const id = form.get("request") ?? "";
      const entry = registrations.get(id);
      registrations.delete(id);
      const subject = form.get("subject");
      if (
        !entry ||
        entry.cohort !== cohort ||
        entry.expires <= Date.now() ||
        !["learner-a", "learner-b", "cancel"].includes(subject ?? "")
      )
        return new Response("Invalid review consent", { status: 400, headers });
      const target = new URL(origin + accountPath + "callback");
      target.searchParams.set("state", entry.params.get("state") ?? "");
      if (subject === "cancel" || !subject) {
        target.searchParams.set("error", "access_denied");
      } else {
        const value = token();
        if (codes.size >= 128)
          return new Response(null, { status: 429, headers });
        codes.set(value, {
          params: entry.params,
          subject: cohort + ":" + subject,
          expires: Date.now() + 60_000,
        });
        target.searchParams.set("code", value);
      }
      return new Response(null, {
        status: 303,
        headers: { ...headers, Location: target.href },
      });
    }
    return new Response(null, { status: 405, headers });
  }
  return Object.assign(handle, { close });
}
