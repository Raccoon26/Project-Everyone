import {
  callbackReasons,
  callbackStages,
  type CallbackDiagnostic,
} from "../account/diagnostics.ts";
import type { Database } from "./db.ts";

export const diagnosticRetention = 60 * 60_000;
const maximumRows = 256;

export async function pruneAuthDiagnostics(db: Database, now: number) {
  await db
    .prepare("DELETE FROM pe_auth_diagnostics WHERE at<=?")
    .bind(now - diagnosticRetention)
    .all();
}

export function d1AuthDiagnostics(db: Database): CallbackDiagnostic {
  return async ({ correlation, at, stage, reason, status }) => {
    if (
      !/^[a-f0-9-]{36}$/u.test(correlation) ||
      !Number.isSafeInteger(at) ||
      at < 0 ||
      !callbackStages.includes(stage) ||
      (reason !== undefined && !callbackReasons.includes(reason)) ||
      (status !== undefined &&
        (!Number.isInteger(status) || status < 100 || status > 599))
    )
      return;
    await db.batch([
      db
        .prepare("DELETE FROM pe_auth_diagnostics WHERE at<=?")
        .bind(at - diagnosticRetention),
      db
        .prepare(
          "DELETE FROM pe_auth_diagnostics WHERE id IN (SELECT id FROM pe_auth_diagnostics ORDER BY at,id LIMIT max(0,(SELECT count(*) FROM pe_auth_diagnostics)-?))",
        )
        .bind(maximumRows - 1),
      db
        .prepare(
          "INSERT INTO pe_auth_diagnostics(id,correlation,at,stage,reason,status) VALUES(?,?,?,?,?,?)",
        )
        .bind(
          crypto.randomUUID(),
          correlation,
          at,
          stage,
          reason ?? null,
          status ?? null,
        ),
    ]);
  };
}
