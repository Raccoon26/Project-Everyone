import { createAccountService, response } from "../account/service.ts";
import { googleProvider } from "../account/oidc.ts";
import { projectCloudflareAccountId } from "../../tools/cloudflare-account.ts";
import { d1Accounts, purgeClosedAccount } from "./account-repository.ts";
import { syncApi } from "./api.ts";
import { d1AuthDiagnostics, pruneAuthDiagnostics } from "./auth-diagnostics.ts";
import { accountSecurity } from "./account-security.ts";
import { restoreGate } from "./deletion-journal.ts";
import { privacyOperators, privacyRequestApi } from "./privacy-requests.ts";
import { metered, type Database, type Usage } from "./db.ts";
import {
  configuredOperation,
  type OperatingEnvironment,
} from "../operations.ts";

type Environment = OperatingEnvironment & {
  DB: Database;
  DELETION_JOURNAL?: Database;
  PRIVACY_ENABLED?: string;
  PRIVACY_OPERATORS?: string;
  PRIVACY_CONTACT?: string;
  PUBLIC_ORIGIN?: string;
  SYNC_ENABLED?: string;
  SYNC_READ_ONLY?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  AUTH_DIAGNOSTICS_ENABLED?: string;
  PASSKEY_ENABLED?: string;
  SYNC_RATE?: { limit(input: { key: string }): Promise<{ success: boolean }> };
  SYNC_METRICS?: { writeDataPoint(data: { doubles: number[] }): void };
};

// Cache only the provider and verified public signing keys. Session and account
// authorization always use the current request and current D1 state.
let providerCache:
  | {
      client: string;
      secret: string;
      provider: ReturnType<typeof googleProvider>;
    }
  | undefined;
function providerFor(client: string, secret: string) {
  if (providerCache?.client !== client || providerCache.secret !== secret)
    providerCache = {
      client,
      secret,
      provider: googleProvider(client, secret),
    };
  return providerCache.provider;
}

function configured(env: Environment) {
  return (
    env.SYNC_ENABLED === "1" &&
    env.CLOUDFLARE_ACCOUNT_ID === projectCloudflareAccountId &&
    Boolean(
      env.PUBLIC_ORIGIN &&
      env.GOOGLE_CLIENT_ID &&
      env.GOOGLE_CLIENT_SECRET &&
      env.DB &&
      env.DELETION_JOURNAL,
    )
  );
}

export default {
  async fetch(request: Request, env: Environment) {
    if (env.CLOUDFLARE_ACCOUNT_ID !== projectCloudflareAccountId)
      return response(404, { error: "unavailable" });
    const path = new URL(request.url).pathname;
    const privacy = path.startsWith("/api/account/privacy/");
    if (privacy && env.PRIVACY_ENABLED !== "1")
      return response(404, { error: "unavailable" });
    if (
      !configured(env) &&
      !(
        privacy &&
        env.PRIVACY_ENABLED === "1" &&
        env.PUBLIC_ORIGIN &&
        env.DB &&
        env.DELETION_JOURNAL
      )
    )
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
    const db = metered(env.DB, env.SYNC_METRICS ? usage : undefined);
    const journal = metered(
      env.DELETION_JOURNAL!,
      env.SYNC_METRICS ? usage : undefined,
    );
    try {
      if (!(await restoreGate(db, journal)).ready)
        return response(
          503,
          { error: "maintenance" },
          { "Retry-After": "120" },
        );
      if (privacy) {
        if (
          env.PRIVACY_ENABLED !== "1" ||
          !env.PRIVACY_OPERATORS ||
          !env.SYNC_RATE ||
          !env.PRIVACY_CONTACT ||
          !/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/u.test(
            env.PRIVACY_CONTACT,
          )
        )
          return response(404, { error: "unavailable" });
        return await privacyRequestApi(
          db,
          journal,
          env.PUBLIC_ORIGIN!,
          privacyOperators(env.PRIVACY_OPERATORS),
          async (key) => (await env.SYNC_RATE!.limit({ key })).success,
          Date.now,
          env.PRIVACY_CONTACT,
        )(request);
      }
      // Only writes consume the upload decision. A fresh operation observation
      // is still required for every push; no authorization decision is cached.
      const operation =
        path === "/api/account/sync/push"
          ? configuredOperation(env)
          : undefined;
      const endpoint = createAccountService(
        env.PUBLIC_ORIGIN!,
        providerFor(env.GOOGLE_CLIENT_ID!, env.GOOGLE_CLIENT_SECRET!),
        {
          store: d1Accounts(db, journal),
          ...(env.PASSKEY_ENABLED === "1" && {
            security: accountSecurity(
              db,
              env.PUBLIC_ORIGIN!,
              Date.now,
              journal,
            ),
          }),
          ...(env.AUTH_DIAGNOSTICS_ENABLED === "1" && {
            diagnostics: d1AuthDiagnostics(db),
          }),
          sync: syncApi(db, usage, {
            ...(env.SYNC_RATE && {
              rate: async (key) =>
                (await env.SYNC_RATE!.limit({ key })).success,
            }),
            readOnly:
              env.SYNC_READ_ONLY === "1" ||
              (operation !== undefined &&
                !operation.upload &&
                operation.state !== "slow"),
            deferWritesSeconds:
              operation?.state === "slow" ? operation.retryAfter : undefined,
          }),
        },
      );
      return await endpoint(request);
    } catch {
      return response(503, { error: "unavailable" });
    } finally {
      if (env.SYNC_METRICS) {
        try {
          env.SYNC_METRICS.writeDataPoint({
            doubles: [
              usage.requests,
              usage.rowsRead,
              usage.rowsWritten,
              usage.databaseMs,
              usage.incomingBytes,
              usage.outgoingBytes,
              usage.duplicates,
              usage.retries,
              usage.conflicts,
            ],
          });
        } catch {
          // Telemetry is optional and must never interrupt account requests.
        }
      }
    }
  },
  async scheduled(_controller: unknown, env: Environment) {
    if (
      configured(env) &&
      (await restoreGate(env.DB, env.DELETION_JOURNAL!)).ready
    ) {
      if (env.AUTH_DIAGNOSTICS_ENABLED === "1")
        await pruneAuthDiagnostics(env.DB, Date.now());
      await purgeClosedAccount(
        env.DB,
        Date.now(),
        undefined,
        env.DELETION_JOURNAL,
      );
    }
  },
};
