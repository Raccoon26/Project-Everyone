import { inspectBackup } from "../../packages/progress-engine/src/backup.ts";
import { languageRegistry } from "../../packages/localization/src/routes.ts";
import {
  accountPath,
  transferLimit,
  type AccountStatus,
  type Receipt,
} from "./contracts.ts";
import { digest, object, PayloadLimit, readText, token } from "./http.ts";
import { OidcFailure, type IdentityProvider } from "./oidc.ts";
import { callbackReporter, type CallbackDiagnostic } from "./diagnostics.ts";
import { memoryAccounts, type AccountStore } from "./store.ts";
import type { AccountSecurity } from "../sync/account-security.ts";
import { DeletionJournalUnavailable } from "../sync/deletion-journal.ts";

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
    diagnostics?: CallbackDiagnostic;
    security?: AccountSecurity;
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
    (review
      ? !["127.0.0.1", "localhost"].includes(site.hostname)
      : site.protocol !== "https:")
  )
    throw new Error("Invalid account origin");
  const now = options.now ?? Date.now;
  const prefix = review ? "" : "__Host-";
  const browserFlow = prefix + "pe_flow";
  const browserSession = prefix + "pe_session";
  const browserSetup = prefix + "pe_setup";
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
    const privateEndpoint = route.startsWith("sync/")
      ? options.sync
      : route.startsWith("editorial/")
        ? options.editorial
        : undefined;
    // Reject invalid method/origin before hashing cookies or querying D1.
    // The callback and read-only session/transfer have their original checks.
    const read =
      request.method === "GET" &&
      ["callback", "session", "transfer"].includes(route);
    if (!read || privateEndpoint) {
      if (request.method !== "POST") return response(405, { error: "method" });
      if (request.headers.get("origin") !== origin)
        return response(403, { error: "origin" });
    }
    const time = now();
    const rawSession = cookieValue(request, browserSession);
    const key = rawSession && (await digest(rawSession));
    const rawSetup =
      options.security &&
      (route === "callback" ||
        route === "session" ||
        route.startsWith("security/"))
        ? cookieValue(request, browserSetup)
        : undefined;
    const setupKey = rawSetup && (await digest(rawSetup));
    if (request.method === "GET" && url.pathname === callback) {
      const report = callbackReporter(options.diagnostics, now);
      await report("callback_received");
      const state = cookieValue(request, browserFlow);
      const cleared = cookie(browserFlow, "", 0);
      let returnTo = "/login/";
      let stage: Parameters<typeof report>[0] = "state_validation_failed";
      let reason: Parameters<typeof report>[1] = "database_failure";
      const fail = () => redirect(returnTo + "?account=failed", [cleared]);
      try {
        if (
          !state ||
          url.searchParams.getAll("state").length !== 1 ||
          state !== url.searchParams.get("state")
        ) {
          await report(stage, "missing_or_mismatched_state");
          return fail();
        }
        const flow = await store.consumeFlow(
          await digest(state),
          time - flowAge,
        );
        if (!flow) {
          await report(stage, "missing_or_expired_flow");
          return fail();
        }
        returnTo = returnPath(flow.returnTo);
        const code = url.searchParams.get("code");
        if (
          url.searchParams.getAll("code").length !== 1 ||
          !code ||
          code.length > 2048 ||
          url.searchParams.has("error")
        ) {
          await report(stage, "provider_denied_or_missing_code");
          return fail();
        }
        await report("state_validated");
        stage = "token_exchange_failed";
        reason = "other_provider_error";
        const identity = await provider.exchange({
          code,
          redirect: origin + callback,
          verifier: flow.verifier,
          nonce: flow.nonce,
          report,
        });
        stage = "account_lookup_failed";
        reason = "database_failure";
        const raw = token();
        const [identityKey, sessionKey] = await Promise.all([
          digest(JSON.stringify([identity.issuer, identity.subject])),
          digest(raw),
        ]);
        const session = await store.active(key, now());
        const accountId = await store.identity(identityKey, false);
        if (flow.sessionKey) {
          if (
            key !== flow.sessionKey ||
            !accountId ||
            session?.account !== accountId
          ) {
            await report(stage, "fresh_proof_required");
            return fail();
          }
          if (identity.authenticatedAt === undefined) {
            await report(stage, "fresh_proof_missing");
            return fail();
          }
          if (
            identity.authenticatedAt < flow.started - 30_000 ||
            now() - identity.authenticatedAt > flowAge
          ) {
            await report(stage, "fresh_proof_stale");
            return fail();
          }
        } else if (session) {
          await report(stage, "account_switch_denied");
          return fail();
        }
        stage = "session_cookie_failed";
        reason = "invalid_cookie_response";
        // Construct both Set-Cookie fields before committing account/session writes.
        const success = redirect(returnTo, [
          cleared,
          cookie(browserSession, raw, 8 * 3600),
        ]);
        const current = now();
        const next = {
          csrf: token(),
          expires: current + 480 * minutes,
          idleUntil: current + 30 * minutes,
          freshUntil: flow.sessionKey ? current + flowAge : 0,
        };
        stage = accountId ? "session_write_failed" : "account_create_failed";
        reason = accountId
          ? "database_failure"
          : "atomic_account_session_failed";
        const created = accountId
          ? await store.startSession(
              sessionKey,
              { ...next, account: accountId },
              flow.sessionKey,
              current,
            )
          : await store.signIn(
              identityKey,
              sessionKey,
              next,
              current,
              options.security && flow.setupKey && setupKey === flow.setupKey
                ? { secret: setupKey, expires: current + flowAge }
                : undefined,
            );
        if (!created) {
          await report(stage, "session_unavailable");
          return fail();
        }
        await report("session_written");
        await report("callback_completed", undefined, success.status);
        return success;
      } catch (error) {
        if (error instanceof OidcFailure)
          await report(error.stage, error.reason, error.status);
        else await report(stage, reason);
        return fail();
      }
    }
    const session = await store.active(key, time);

    if (privateEndpoint) {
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

    if (request.method === "GET" && route === "session") {
      const result: AccountStatus = session
        ? {
            account: session.account,
            csrf: session.csrf,
            fresh: session.freshUntil > time,
            transfers: await store.receipts(session.account),
            ...(options.sync ? { sync: true as const } : {}),
            ...(options.security &&
              key && {
                security: await options.security.status({
                  account: session.account,
                  session: key,
                  now: time,
                  setup: setupKey,
                }),
              }),
          }
        : {
            account: null,
            ...(options.security && { passkeySetup: true as const }),
          };
      return response(200, result);
    }

    if (request.method === "GET" && route === "transfer") {
      if (!session) return response(401, { error: "signed-out" });
      const stored = await store.transfer(
        session.account,
        url.searchParams.get("id") ?? "",
        key ? { session: key, now } : undefined,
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
      if (route.startsWith("security/")) {
        if (!options.security || !session || !key)
          return response(404, { error: "unavailable" });
        const data = object(JSON.parse(await readText(request, 64 * 1024)));
        if (
          data.account !== session.account ||
          request.headers.get("x-account-target") !== session.account
        )
          return response(409, { error: "target" });
        const result = await options.security.handle(
          route.slice("security/".length),
          data,
          {
            account: session.account,
            session: key,
            now: time,
            setup: setupKey,
          },
        );
        return response(result.status, result.data);
      }
      switch (route) {
        case "start": {
          const { returnTo, confirm, enroll } = object(
            JSON.parse(await readText(request, 2048)),
          );
          if (confirm !== true) return response(400, { error: "confirmation" });
          const state = token();
          const nonce = token();
          const verifier = token();
          const setup =
            options.security && !session && enroll === true
              ? token()
              : undefined;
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
              setupKey: setup ? await digest(setup) : undefined,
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
          if (session) {
            parameters.set("max_age", "0");
            // Google supplies auth_time only for eligible clients with the
            // additional claim enabled. The signed proof remains mandatory.
            parameters.set(
              "claims",
              JSON.stringify({ id_token: { auth_time: { essential: true } } }),
            );
          }
          const started = response(
            200,
            { location: provider.authorization(parameters).href },
            {
              "Set-Cookie": cookie(browserFlow, state, flowAge / 1000),
            },
          );
          if (options.security && !session)
            started.headers.append(
              "Set-Cookie",
              cookie(browserSetup, setup ?? "", setup ? 600 : 0),
            );
          return started;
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
          const body = object(JSON.parse(await readText(request, 2048)));
          if (
            !session ||
            body.confirm !== route ||
            body.account !== session.account
          )
            return response(400, { error: "confirmation" });
          const supplied = body.proof;
          const passkey =
            options.security &&
            typeof supplied === "string" &&
            /^[A-Za-z0-9_-]{43}$/u.test(supplied)
              ? await digest(supplied)
              : undefined;
          if (
            (supplied !== undefined && !passkey) ||
            (!passkey && session.freshUntil <= time)
          )
            return response(403, { error: "reauthentication" });
          if (
            passkey &&
            request.headers.get("x-account-target") !== session.account
          )
            return response(409, { error: "target" });
          if (
            !key ||
            !(await store.closeAccount(
              session.account,
              key,
              route === "delete",
              now(),
              passkey,
            ))
          )
            return response(401, { error: "session" });
          if (route === "delete" && options.security)
            await options.security.purge(session.account, now());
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
      if (error instanceof DeletionJournalUnavailable)
        return response(
          503,
          { error: "deletion-pending" },
          { "Retry-After": "120" },
        );
      return error instanceof PayloadLimit
        ? response(413, { error: "size" })
        : response(400, { error: "invalid" });
    }
  };
}
