import production from "./production-worker.ts";
import { projectCloudflareAccountId } from "../tools/cloudflare-account.ts";
import { digest } from "./account/http.ts";
import { createAccountService, response } from "./account/service.ts";
import { accountPath } from "./account/contracts.ts";
import { d1Accounts } from "./sync/account-repository.ts";
import { syncApi } from "./sync/api.ts";
import { metered, type Usage } from "./sync/db.ts";
import { configuredOperation } from "./operations.ts";

type Environment = Parameters<typeof production.fetch>[1] & {
  ISOLATION_ACCESS_DIGEST?: string;
  ISOLATION_EXPIRES?: string;
  ISOLATION_SYNTHETIC_SYNC?: string;
  ISOLATION_GOOGLE_TEST?: string;
};

function privateResponse(result: Response) {
  const headers = new Headers(result.headers);
  headers.set("Cache-Control", "private, no-store");
  headers.set("X-Robots-Tag", "noindex, nofollow");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(result.body, { status: result.status, headers });
}

async function authorized(request: Request, expected: string) {
  const authorization = request.headers.get("Authorization") ?? "";
  if (!/^Basic [A-Za-z0-9+/=]{8,256}$/u.test(authorization)) return false;
  const actual = await digest(authorization);
  let difference = 0;
  for (let i = 0; i < actual.length; i++)
    difference |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return difference === 0;
}

// Only the explicitly isolated entrypoint offers pre-seeded synthetic sessions.
// It never exchanges a Google authorization code or issues a new identity.
async function syntheticAccount(request: Request, env: Environment) {
  const route = new URL(request.url).pathname.slice(accountPath.length);
  if (route === "start" || route === "callback")
    return response(404, { error: "unavailable" });
  const usage: Usage = {
    requests: 1,
    rowsRead: 0,
    rowsWritten: 0,
    databaseMs: 0,
    incomingBytes: 0,
    outgoingBytes: 0,
    duplicates: 0,
    retries: 0,
    conflicts: 0,
  };
  const db = metered(env.DB, usage);
  const operation = configuredOperation(env);
  const account = createAccountService(
    env.PUBLIC_ORIGIN!,
    {
      authorization: () => {
        throw new Error("Synthetic sessions only");
      },
      exchange: async () => {
        throw new Error("Synthetic sessions only");
      },
    },
    {
      store: d1Accounts(db),
      sync: syncApi(db, usage, {
        readOnly:
          env.SYNC_READ_ONLY === "1" ||
          (!operation.upload && operation.state !== "slow"),
        deferWritesSeconds:
          operation.state === "slow" ? operation.retryAfter : undefined,
      }),
    },
  );
  let result: Response;
  try {
    result = await account(request);
  } catch {
    result = response(503, { error: "unavailable" });
  }
  const headers = new Headers(result.headers);
  headers.set("X-PE-D1-Reads", String(usage.rowsRead));
  headers.set("X-PE-D1-Writes", String(usage.rowsWritten));
  headers.set("X-PE-D1-Ms", String(usage.databaseMs));
  return new Response(result.body, { status: result.status, headers });
}

export default {
  async fetch(request: Request, env: Environment) {
    const url = new URL(request.url);
    const expires = Number(env.ISOLATION_EXPIRES);
    const expected = env.ISOLATION_ACCESS_DIGEST ?? "";
    if (
      env.CLOUDFLARE_ACCOUNT_ID !== projectCloudflareAccountId ||
      !env.PUBLIC_ORIGIN ||
      url.origin !== env.PUBLIC_ORIGIN ||
      url.protocol !== "https:" ||
      !Number.isSafeInteger(expires) ||
      expires <= Date.now() ||
      !/^[A-Za-z0-9_-]{43}$/u.test(expected)
    )
      return privateResponse(response(404, { error: "unavailable" }));
    if (!(await authorized(request, expected)))
      return privateResponse(
        response(
          401,
          { error: "authentication" },
          {
            "WWW-Authenticate":
              'Basic realm="Project Everyone isolated validation", charset="UTF-8"',
          },
        ),
      );
    // Dedicated Google testing is deliberately separate from synthetic sessions.
    // Only the explicitly configured isolated origin receives the test client.
    const googleTest =
      env.ISOLATION_GOOGLE_TEST === "1" &&
      env.ISOLATION_SYNTHETIC_SYNC !== "1" &&
      env.SYNC_ENABLED === "1" &&
      Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
    if (
      !googleTest &&
      (env.SYNC_ENABLED === "1" ||
        env.GOOGLE_CLIENT_ID ||
        env.GOOGLE_CLIENT_SECRET ||
        env.ISOLATION_GOOGLE_TEST === "1")
    )
      return privateResponse(response(404, { error: "unavailable" }));
    if (
      url.pathname.startsWith(accountPath) &&
      env.ISOLATION_SYNTHETIC_SYNC === "1"
    )
      return privateResponse(await syntheticAccount(request, env));
    return privateResponse(await production.fetch(request, env));
  },
};
