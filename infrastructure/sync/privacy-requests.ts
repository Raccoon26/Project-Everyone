import { digest, object, readText, token } from "../account/http.ts";
import { response } from "../account/service.ts";
import { first, type Database } from "./db.ts";
import { accountId, recordDeletion } from "./deletion-journal.ts";
import { purgeClosedAccount } from "./account-repository.ts";

const prefix = "/api/account/privacy/";
const isSecret = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{43}$/u.test(value);
const reasonCodes = [
  "insufficient-evidence",
  "identity-mismatch",
  "google-access-required",
  "duplicate",
  "outside-scope",
] as const;
type Role = "reviewer" | "executor" | "auditor";
type Operator = { actor: string; role: Role; digest: string };
type Case = {
  reference: string;
  kind: "recover" | "delete";
  state: "pending" | "approved" | "rejected" | "executing" | "completed";
  target: string | null;
  reviewer: string | null;
  executor: string | null;
  decision: string | null;
  evidence: string | null;
  requested: number;
  updated: number;
  appeals: number;
};

export function privacyOperators(raw: string): Operator[] {
  const values: unknown = JSON.parse(raw);
  if (!Array.isArray(values) || values.length > 32)
    throw new Error("Invalid privacy operators");
  const operators = values.map((value) => {
    const row = object(value);
    if (
      typeof row.actor !== "string" ||
      !/^[a-z0-9-]{3,40}$/u.test(row.actor) ||
      !["reviewer", "executor", "auditor"].includes(String(row.role)) ||
      !isSecret(row.digest)
    )
      throw new Error("Invalid privacy operator");
    return { actor: row.actor, role: row.role as Role, digest: row.digest };
  });
  if (
    new Set(operators.map((row) => row.actor)).size !== operators.length ||
    new Set(operators.map((row) => row.digest)).size !== operators.length ||
    operators.filter((row) => row.role === "reviewer").length < 2 ||
    !operators.some((row) => row.role === "executor") ||
    !operators.some((row) => row.role === "auditor")
  )
    throw new Error(
      "Distinct review, appeal, execution and audit roles required",
    );
  return operators;
}

const referenceOf = (secret: string) => digest("privacy-case:v1:" + secret);
const caseFields =
  "reference,kind,state,target,reviewer,executor,decision,evidence,requested,updated,appeals";
const getCase = (db: Database, reference: string) =>
  first<Case>(
    db
      .prepare(`SELECT ${caseFields} FROM pe_privacy_cases WHERE reference=?`)
      .bind(reference),
  );
const publicCase = (row: Case) => ({
  reference: row.reference,
  kind: row.kind,
  status: row.state,
  reason: row.state === "rejected" ? row.decision : undefined,
  appealAvailable: row.state === "rejected" && row.appeals === 0,
});

async function executeCase(
  primary: Database,
  journal: Database,
  row: Case,
  now: number,
  recoveryCode: unknown,
) {
  if (!accountId(row.target)) throw new Error("Verified target required");
  const target = row.target;
  const marker = token();
  const receipt =
    "EXISTS (SELECT 1 FROM pe_privacy_executions WHERE reference=? AND marker=?)";
  if (row.kind === "delete") {
    // Independently authorized case is durable first; even a failed account
    // write cannot erase the approved deletion during Time Travel.
    await recordDeletion(journal, target, now);
    await primary.batch([
      primary
        .prepare(
          "INSERT INTO pe_privacy_executions(reference,kind,marker,completed) VALUES(?,'delete',?,?) ON CONFLICT DO NOTHING",
        )
        .bind(row.reference, marker, now),
      primary
        .prepare(
          `UPDATE pe_accounts SET identity=NULL,deleted_at=coalesce(deleted_at,?) WHERE id=? AND ${receipt}`,
        )
        .bind(now, target, row.reference, marker),
      ...[
        "DELETE FROM pe_flows WHERE session_key IN (SELECT key FROM pe_sessions WHERE account=?)",
        "DELETE FROM pe_sessions WHERE account=?",
        "DELETE FROM pe_passkeys WHERE account=?",
        "DELETE FROM pe_recovery WHERE account=?",
        "DELETE FROM pe_privacy_requests WHERE account=?",
      ].map((sql) =>
        primary
          .prepare(sql + " AND " + receipt)
          .bind(target, row.reference, marker),
      ),
    ]);
    await purgeClosedAccount(primary, now, target, journal);
    return {
      complete: !(await first(
        primary.prepare("SELECT 1 FROM pe_accounts WHERE id=?").bind(target),
      )),
    };
  }

  if (!isSecret(recoveryCode)) throw new Error("New recovery code required");
  const codeHash = await digest(recoveryCode);
  await primary.batch([
    primary
      .prepare(
        `INSERT INTO pe_privacy_executions(reference,kind,marker,completed)
       SELECT ?,'recover',?,? WHERE EXISTS (SELECT 1 FROM pe_accounts WHERE id=? AND deleted_at IS NULL)
       ON CONFLICT DO NOTHING`,
      )
      .bind(row.reference, marker, now, target),
    primary
      .prepare(
        `INSERT INTO pe_recovery(account,code_hash,created,expires,operator_case)
       SELECT ?,?,?,?,? WHERE ${receipt}
       ON CONFLICT(account) DO UPDATE SET code_hash=excluded.code_hash,created=excluded.created,
       expires=excluded.expires,operator_case=excluded.operator_case`,
      )
      .bind(
        target,
        codeHash,
        now,
        now + 10 * 60_000,
        row.reference,
        row.reference,
        marker,
      ),
    primary
      .prepare(
        `DELETE FROM pe_flows WHERE session_key IN (SELECT key FROM pe_sessions WHERE account=?) AND ${receipt}`,
      )
      .bind(target, row.reference, marker),
    primary
      .prepare(`DELETE FROM pe_sessions WHERE account=? AND ${receipt}`)
      .bind(target, row.reference, marker),
  ]);
  const completed = await first(
    primary
      .prepare(
        "SELECT 1 FROM pe_privacy_executions WHERE reference=? AND kind='recover'",
      )
      .bind(row.reference),
  );
  const available = await first(
    primary
      .prepare(
        "SELECT 1 FROM pe_recovery WHERE account=? AND operator_case=? AND code_hash=? AND expires>?",
      )
      .bind(target, row.reference, codeHash, now),
  );
  return { complete: Boolean(completed), grantAvailable: Boolean(available) };
}

/** A separate role credential never exposes account records or study data. */
export function privacyRequestApi(
  primary: Database,
  journal: Database,
  origin: string,
  operators: Operator[],
  rate: (key: string) => Promise<boolean>,
  clock = Date.now,
  contact?: string,
) {
  return async (request: Request) => {
    const url = new URL(request.url);
    const route = url.pathname.slice(prefix.length);
    if (url.origin !== origin || !url.pathname.startsWith(prefix))
      return response(404, { error: "unavailable" });
    if (route === "available" && request.method === "GET")
      return response(200, { available: true, contact });
    if (request.method !== "POST") return response(405, { error: "method" });
    if (
      request.headers.get("origin") !== origin ||
      request.headers.get("content-type")?.split(";")[0] !== "application/json"
    )
      return response(403, { error: "request" });
    try {
      const now = clock();
      const body = object(JSON.parse(await readText(request, 2048)));
      if (["submit", "status", "appeal"].includes(route)) {
        if (!(await rate("privacy-public:" + route)))
          return response(429, { error: "rate" });
        if (!isSecret(body.secret)) return response(400, { error: "request" });
        const reference = await referenceOf(body.secret);
        if (route === "submit") {
          if (body.kind !== "recover" && body.kind !== "delete")
            return response(400, { error: "request" });
          // No account identifier, email, evidence file, IP or student data is
          // accepted from an anonymous requester. The key is idempotent.
          if (
            Object.keys(body).some((key) => key !== "kind" && key !== "secret")
          )
            return response(400, { error: "request" });
          await journal
            .prepare(
              `INSERT INTO pe_privacy_cases(reference,kind,requested,updated,state)
             SELECT ?,?,?,?,'pending' WHERE
             (SELECT count(*) FROM pe_privacy_cases WHERE requested>?)<20
             AND (SELECT count(*) FROM pe_privacy_cases WHERE state IN ('pending','approved','executing'))<500
             ON CONFLICT(reference) DO NOTHING`,
            )
            .bind(reference, body.kind, now, now, now - 60_000)
            .all();
          const row = await getCase(journal, reference);
          return row?.kind === body.kind
            ? response(202, publicCase(row))
            : response(429, { error: "request-unavailable" });
        }
        if (route === "appeal")
          await journal
            .prepare(
              `UPDATE pe_privacy_cases SET state='pending',appeals=appeals+1,updated=?,target=NULL,
             decision=NULL,evidence=NULL,executor=NULL,event_actor='requester'
             WHERE reference=? AND state='rejected' AND appeals=0`,
            )
            .bind(now, reference)
            .all();
        const row = await getCase(journal, reference);
        return row
          ? response(200, publicCase(row))
          : response(404, { error: "unavailable" });
      }

      const bearer = request.headers
        .get("authorization")
        ?.match(/^Bearer ([A-Za-z0-9_-]{43})$/u)?.[1];
      const hash = bearer && (await digest(bearer));
      const operator = operators.find((entry) => entry.digest === hash);
      if (!operator || !(await rate("privacy-operator:" + operator.actor)))
        return response(403, { error: "authorization" });
      if (route === "operator/list") {
        const state = body.state;
        if (
          ![
            "pending",
            "approved",
            "rejected",
            "executing",
            "completed",
          ].includes(String(state))
        )
          return response(400, { error: "request" });
        const rows = await journal
          .prepare(
            `SELECT ${caseFields} FROM pe_privacy_cases WHERE state=? AND reference>? ORDER BY reference LIMIT 100`,
          )
          .bind(String(state), isSecret(body.after) ? body.after : "")
          .all<Case>();
        return response(200, { cases: rows.results });
      }
      if (!isSecret(body.reference)) return response(400, { error: "request" });
      const row = await getCase(journal, body.reference);
      if (!row) return response(404, { error: "unavailable" });
      if (route === "operator/audit" && operator.role === "auditor") {
        const events = await journal
          .prepare(
            "SELECT actor,action,reason,occurred FROM pe_privacy_events WHERE reference=? ORDER BY id",
          )
          .bind(row.reference)
          .all();
        return response(200, { events: events.results });
      }
      if (route === "operator/review" && operator.role === "reviewer") {
        if (row.state !== "pending" || row.reviewer === operator.actor)
          return response(409, { error: "state" });
        let changed;
        if (
          body.decision === "reject" &&
          reasonCodes.some((code) => code === body.reason)
        ) {
          changed = await first(
            journal
              .prepare(
                "UPDATE pe_privacy_cases SET state='rejected',reviewer=?,decision=?,event_actor=?,updated=? WHERE reference=? AND state='pending' RETURNING reference",
              )
              .bind(
                operator.actor,
                String(body.reason),
                operator.actor,
                now,
                row.reference,
              ),
          );
        } else if (
          body.decision === "approve" &&
          accountId(body.target) &&
          typeof body.evidence === "string" &&
          /^[A-Za-z0-9_-]{16,64}$/u.test(body.evidence) &&
          (row.kind === "delete"
            ? body.verification === "verified-owner"
            : body.verification === "verified-owner-google-access")
        ) {
          const account = await first(
            primary
              .prepare(
                "SELECT 1 FROM pe_accounts WHERE id=? AND deleted_at IS NULL",
              )
              .bind(body.target),
          );
          if (!account) return response(409, { error: "verification" });
          changed = await first(
            journal
              .prepare(
                `UPDATE pe_privacy_cases SET state='approved',target=?,reviewer=?,decision='verified-owner',
             evidence=?,event_actor=?,updated=? WHERE reference=? AND state='pending' RETURNING reference`,
              )
              .bind(
                body.target,
                operator.actor,
                body.evidence,
                operator.actor,
                now,
                row.reference,
              ),
          );
        } else return response(400, { error: "verification" });
        return changed
          ? response(200, { status: "recorded" })
          : response(409, { error: "state" });
      }
      if (route === "operator/execute" && operator.role === "executor") {
        if (row.state === "completed")
          return response(200, { status: "completed" });
        if (
          row.reviewer === operator.actor ||
          (row.kind === "recover" && !isSecret(body.recoveryCode))
        )
          return response(403, { error: "authorization" });
        const acquired = await first<Case>(
          journal
            .prepare(
              `UPDATE pe_privacy_cases SET state='executing',executor=?,event_actor=?,updated=?
           WHERE reference=? AND reviewer<>? AND (state='approved' OR (state='executing' AND executor=?))
           RETURNING ${caseFields}`,
            )
            .bind(
              operator.actor,
              operator.actor,
              now,
              row.reference,
              operator.actor,
              operator.actor,
            ),
        );
        if (!acquired) return response(409, { error: "state" });
        const result = await executeCase(
          primary,
          journal,
          acquired,
          now,
          body.recoveryCode,
        );
        if (result.complete)
          await journal
            .prepare(
              "UPDATE pe_privacy_cases SET state='completed',event_actor=?,updated=? WHERE reference=? AND state='executing' AND executor=?",
            )
            .bind(operator.actor, now, row.reference, operator.actor)
            .all();
        return response(result.complete ? 200 : 202, {
          status: result.complete ? "completed" : "executing",
          ...("grantAvailable" in result
            ? { grantAvailable: result.grantAvailable }
            : {}),
        });
      }
      return response(403, { error: "authorization" });
    } catch {
      return response(503, { error: "request-unavailable" });
    }
  };
}
