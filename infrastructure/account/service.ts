import { inspectBackup } from "../../packages/progress-engine/src/backup.ts";
import { languageRegistry } from "../../packages/localization/src/routes.ts";
import {
  accountPath,
  transferLimit,
  type AccountStatus,
  type Receipt,
} from "./contracts.ts";
import { digest, object, PayloadLimit, readText, token } from "./http.ts";
import type { IdentityProvider } from "./oidc.ts";

const minutes = 60_000;
const flowAge = 5 * minutes;
const sameSite = "; Path=/; HttpOnly; SameSite=Lax";
const noStore = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex",
};
const callback = accountPath + "callback";

type Flow = {
  started: number;
  nonce: string;
  verifier: string;
  returnTo: string;
  sessionKey?: string;
};
type Session = {
  account: string;
  csrf: string;
  expires: number;
  idleUntil: number;
  freshUntil: number;
};
type Account = {
  identity: string;
  transfers: Map<string, { receipt: Receipt; body: string }>;
};

function response(status: number, data: unknown, extra?: HeadersInit) {
  const headers = new Headers(noStore);
  new Headers(extra).forEach((value, key) => headers.set(key, value));
  return Response.json(data, { status, headers });
}

function redirect(location: string, cookies: string[]) {
  const headers = new Headers({ ...noStore, Location: location });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers });
}

function cookieValue(request: Request, name: string) {
  const matching = (request.headers.get("cookie") ?? "")
    .split(";")
    .map((value) => value.trim())
    .filter((value) => value.startsWith(name + "="));
  const value =
    matching.length === 1 ? matching[0]?.slice(name.length + 1) : undefined;
  return value && /^[A-Za-z0-9_-]{43}$/u.test(value) ? value : undefined;
}

function returnPath(value: unknown) {
  if (value === "/login/") return value;
  const lang =
    typeof value === "string"
      ? /^\/([a-z0-9-]+)\/login\/$/u.exec(value)?.[1]
      : undefined;
  if (
    lang &&
    Object.keys(languageRegistry).some((tag) => tag.toLowerCase() === lang)
  )
    return "/" + lang + "/login/";
  return "/login/";
}

/** Single-process contract for review. The deployed store must make these commits atomic. */
export function createAccountService(
  origin: string,
  provider: IdentityProvider,
  options: { loopbackReview?: boolean; now?: () => number } = {},
) {
  const site = new URL(origin);
  const review = options.loopbackReview === true;
  if (
    site.origin !== origin ||
    (review ? site.hostname !== "127.0.0.1" : site.protocol !== "https:")
  )
    throw new Error("Invalid account origin");
  const now = options.now ?? Date.now;
  const prefix = review ? "" : "__Host-";
  const browserFlow = prefix + "pe_flow";
  const browserSession = prefix + "pe_session";
  const accounts = new Map<string, Account>();
  const identities = new Map<string, string>();
  const flows = new Map<string, Flow>();
  const sessions = new Map<string, Session>();

  function cookie(name: string, value: string, seconds: number) {
    return (
      name +
      "=" +
      value +
      sameSite +
      (review ? "" : "; Secure") +
      "; Max-Age=" +
      seconds
    );
  }

  function active(key: string | undefined) {
    const session = key && sessions.get(key);
    return session && session.idleUntil > now() && session.expires > now()
      ? session
      : undefined;
  }

  function revokeAccount(account: string) {
    for (const [key, session] of sessions)
      if (session.account === account) sessions.delete(key);
  }

  return async function account(request: Request) {
    const url = new URL(request.url);
    if (url.origin !== origin || !url.pathname.startsWith(accountPath))
      return response(404, { error: "unavailable" });
    const route = url.pathname.slice(accountPath.length);
    const time = now();
    for (const [key, flow] of flows)
      if (flow.started + flowAge <= time) flows.delete(key);
    for (const key of sessions.keys()) if (!active(key)) sessions.delete(key);

    const rawSession = cookieValue(request, browserSession);
    const key = rawSession && (await digest(rawSession));
    let session = active(key);

    if (request.method === "GET" && url.pathname === callback) {
      const state = cookieValue(request, browserFlow);
      const cleared = cookie(browserFlow, "", 0);
      if (!state || state !== url.searchParams.get("state"))
        return redirect("/login/?account=failed", [cleared]);
      const flowKey = await digest(state);
      const flow = flows.get(flowKey);
      if (flow) flows.delete(flowKey);
      const code = url.searchParams.get("code");
      if (!flow || !code || code.length > 2048 || url.searchParams.has("error"))
        return redirect((flow?.returnTo ?? "/login/") + "?account=failed", [
          cleared,
        ]);
      try {
        const identity = await provider.exchange({
          code,
          redirect: origin + callback,
          verifier: flow.verifier,
          nonce: flow.nonce,
        });
        const raw = token();
        const [identityKey, sessionKey] = await Promise.all([
          digest(JSON.stringify([identity.issuer, identity.subject])),
          digest(raw),
        ]);
        let accountId = identities.get(identityKey);
        session = active(key);
        if (flow.sessionKey) {
          if (
            key !== flow.sessionKey ||
            !accountId ||
            session?.account !== accountId ||
            identity.authenticatedAt === undefined ||
            identity.authenticatedAt < flow.started - 30_000 ||
            now() - identity.authenticatedAt > flowAge
          )
            throw new Error("Fresh account proof required");
        } else if (session) {
          throw new Error("Sign out before switching accounts");
        }
        if (sessions.size >= 512 && !session)
          throw new Error("Session capacity reached");
        if (!accountId) {
          if (accounts.size >= 128) throw new Error("Account capacity reached");
          accountId = crypto.randomUUID();
          accounts.set(accountId, {
            identity: identityKey,
            transfers: new Map(),
          });
          identities.set(identityKey, accountId);
        }
        if (key) sessions.delete(key);
        sessions.set(sessionKey, {
          account: accountId,
          csrf: token(),
          expires: now() + 480 * minutes,
          idleUntil: now() + 30 * minutes,
          freshUntil: flow.sessionKey ? now() + flowAge : 0,
        });
        return redirect(flow.returnTo, [
          cleared,
          cookie(browserSession, raw, 8 * 3600),
        ]);
      } catch {
        return redirect(flow.returnTo + "?account=failed", [cleared]);
      }
    }

    if (request.method === "GET" && route === "session") {
      const result: AccountStatus = session
        ? {
            account: session.account,
            csrf: session.csrf,
            fresh: session.freshUntil > time,
            transfers: [
              ...(accounts.get(session.account)?.transfers.values() ?? []),
            ].map(({ receipt }) => receipt),
          }
        : { account: null };
      return response(200, result);
    }

    if (request.method === "GET" && route === "transfer") {
      if (!session) return response(401, { error: "signed-out" });
      const stored = accounts
        .get(session.account)
        ?.transfers.get(url.searchParams.get("id") ?? "");
      if (!stored) return response(404, { error: "unavailable" });
      return new Response(stored.body, {
        headers: {
          ...noStore,
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Content-Disposition":
            'attachment; filename="project-everyone-account.jsonl"',
        },
      });
    }

    if (request.method !== "POST") return response(405, { error: "method" });
    if (request.headers.get("origin") !== origin)
      return response(403, { error: "origin" });
    if (route === "start" && !session) {
      if (request.headers.has("x-account-csrf"))
        return response(401, { error: "signed-out" });
    } else if (
      !session ||
      request.headers.get("x-account-csrf") !== session.csrf
    ) {
      return response(session ? 403 : 401, { error: "session" });
    }
    if (session)
      session.idleUntil = Math.min(now() + 30 * minutes, session.expires);

    try {
      switch (route) {
        case "start": {
          const { returnTo, confirm } = object(
            JSON.parse(await readText(request, 2048)),
          );
          if (confirm !== true) return response(400, { error: "confirmation" });
          const state = token();
          const nonce = token();
          const verifier = token();
          const [flowKey, challenge] = await Promise.all([
            digest(state),
            digest(verifier),
          ]);
          if (flows.size >= 128) return response(429, { error: "capacity" });
          if (session && !active(key))
            return response(401, { error: "session" });
          flows.set(flowKey, {
            started: now(),
            nonce,
            verifier,
            returnTo: returnPath(returnTo),
            sessionKey: session && key ? key : undefined,
          });
          const parameters = new URLSearchParams({
            redirect_uri: origin + callback,
            response_type: "code",
            scope: "openid",
            code_challenge: challenge,
            code_challenge_method: "S256",
            state,
            nonce,
            prompt: "select_account",
          });
          if (session) parameters.set("max_age", "0");
          return response(
            200,
            { location: provider.authorization(parameters).href },
            {
              "Set-Cookie": cookie(browserFlow, state, flowAge / 1000),
            },
          );
        }
        case "logout":
          if (key) sessions.delete(key);
          return response(
            200,
            {},
            { "Set-Cookie": cookie(browserSession, "", 0) },
          );
        case "revoke":
        case "delete": {
          if (!session || session.freshUntil <= time)
            return response(403, { error: "reauthentication" });
          const body = object(JSON.parse(await readText(request, 2048)));
          if (body.confirm !== route || body.account !== session.account)
            return response(400, { error: "confirmation" });
          if (!active(key)) return response(401, { error: "session" });
          const target = accounts.get(session.account);
          if (!target) return response(401, { error: "session" });
          revokeAccount(session.account);
          if (route === "delete") {
            identities.delete(target.identity);
            accounts.delete(session.account);
          }
          return response(
            200,
            {},
            { "Set-Cookie": cookie(browserSession, "", 0) },
          );
        }
        case "transfer": {
          if (
            !session ||
            request.headers.get("x-account-target") !== session.account
          )
            return response(409, { error: "target" });
          if (request.headers.get("content-type") !== "application/x-ndjson")
            return response(415, { error: "format" });
          const body = await readText(request, transferLimit);
          const blob = new Blob([body]);
          const { header } = await inspectBackup(blob, request.signal);
          if (!header.rowCount) return response(400, { error: "empty" });
          const target = accounts.get(session.account);
          if (!target || !active(key))
            return response(401, { error: "session" });
          const existing = [...target.transfers.values()].find(
            ({ receipt }) => receipt.sha256 === header.sha256,
          );
          if (existing) return response(200, existing.receipt);
          let bytes = 0;
          for (const account of accounts.values())
            for (const { receipt } of account.transfers.values())
              bytes += receipt.bytes;
          if (
            target.transfers.size >= 16 ||
            bytes + blob.size > 64 * 1024 * 1024
          )
            return response(429, { error: "capacity" });
          const receipt = {
            id: crypto.randomUUID(),
            sha256: header.sha256,
            records: header.rowCount,
            bytes: blob.size,
          };
          target.transfers.set(receipt.id, { receipt, body });
          return response(201, receipt);
        }
        default:
          return response(404, { error: "unavailable" });
      }
    } catch (error) {
      return error instanceof PayloadLimit
        ? response(413, { error: "size" })
        : response(400, { error: "invalid" });
    }
  };
}
