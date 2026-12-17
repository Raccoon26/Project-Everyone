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
import { memoryAccounts, type AccountStore } from "./store.ts";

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

export function response(status: number, data: unknown, extra?: HeadersInit) {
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

export function createAccountService(
  origin: string,
  provider: IdentityProvider,
  options: {
    loopbackReview?: boolean;
    now?: () => number;
    store?: AccountStore;
    sync?: (
      request: Request,
      owner: { account: string; session: string; now: number },
    ) => Promise<Response>;
    editorial?: (
      request: Request,
      owner: { account: string; now: number },
    ) => Promise<Response>;
  } = {},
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
  const store = options.store ?? memoryAccounts();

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

  return async function account(request: Request) {
    const url = new URL(request.url);
    if (url.origin !== origin || !url.pathname.startsWith(accountPath))
      return response(404, { error: "unavailable" });
    const route = url.pathname.slice(accountPath.length);
    const time = now();
    const rawSession = cookieValue(request, browserSession);
    const key = rawSession && (await digest(rawSession));
    let session = await store.active(key, time);

    const privateEndpoint = route.startsWith("sync/")
      ? options.sync
      : route.startsWith("editorial/")
        ? options.editorial
        : undefined;
    if (privateEndpoint) {
      if (request.method !== "POST") return response(405, { error: "method" });
      if (request.headers.get("origin") !== origin)
        return response(403, { error: "origin" });
      if (!key || !session) return response(401, { error: "session" });
      if (request.headers.get("x-account-csrf") !== session.csrf)
        return response(403, { error: "session" });
      if (request.headers.get("x-account-target") !== session.account)
        return response(409, { error: "target" });
      if (
        session.idleUntil < time + 25 * minutes &&
        session.idleUntil < session.expires
      )
        await store.touch(key, time + 30 * minutes);
      return privateEndpoint(request, {
        account: session.account,
        session: key,
        now: time,
      });
    }

    if (request.method === "GET" && url.pathname === callback) {
      const state = cookieValue(request, browserFlow);
      const cleared = cookie(browserFlow, "", 0);
      if (!state || state !== url.searchParams.get("state"))
        return redirect("/login/?account=failed", [cleared]);
      const flowKey = await digest(state);
      const flow = await store.consumeFlow(flowKey, time - flowAge);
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
        session = await store.active(key, now());
        let accountId = await store.identity(identityKey, false);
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
        accountId ??= await store.identity(identityKey, true);
        if (!accountId) throw new Error("Account capacity reached");
        const created = await store.startSession(
          sessionKey,
          {
            account: accountId,
            csrf: token(),
            expires: now() + 480 * minutes,
            idleUntil: now() + 30 * minutes,
            freshUntil: flow.sessionKey ? now() + flowAge : 0,
          },
          flow.sessionKey,
          now(),
        );
        if (!created) throw new Error("Session unavailable");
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
            transfers: await store.receipts(session.account),
            ...(options.sync ? { sync: true as const } : {}),
          }
        : { account: null };
      return response(200, result);
    }

    if (request.method === "GET" && route === "transfer") {
      if (!session) return response(401, { error: "signed-out" });
      const stored = await store.transfer(
        session.account,
        url.searchParams.get("id") ?? "",
      );
      if (!stored) return response(404, { error: "unavailable" });
      return new Response(stored, {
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
    if (
      session &&
      key &&
      session.idleUntil < time + 25 * minutes &&
      session.idleUntil < session.expires
    )
      await store.touch(key, time + 30 * minutes);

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
          if (session && !(await store.active(key, now())))
            return response(401, { error: "session" });
          const added = await store.addFlow(
            flowKey,
            {
              started: now(),
              nonce,
              verifier,
              returnTo: returnPath(returnTo),
              sessionKey: session && key ? key : undefined,
            },
            now() - flowAge,
          );
          if (!added) return response(429, { error: "capacity" });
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
          if (key) await store.end(key);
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
          if (
            !key ||
            !(await store.closeAccount(
              session.account,
              key,
              route === "delete",
              now(),
            ))
          )
            return response(401, { error: "session" });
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
          if (!key || !(await store.active(key, now())))
            return response(401, { error: "session" });
          const receipt: Receipt = {
            id: crypto.randomUUID(),
            sha256: header.sha256,
            records: header.rowCount,
            bytes: blob.size,
          };
          const saved = await store.saveTransfer(
            session.account,
            key,
            body,
            receipt,
            now(),
          );
          return saved
            ? response(saved.created ? 201 : 200, saved.receipt)
            : response(429, { error: "capacity" });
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
