import type { Receipt } from "../account/contracts.ts";
import type { AccountStore, Flow, Session } from "../account/store.ts";
import { first, type Database } from "./db.ts";
import {
  DeletionJournalUnavailable,
  recordDeletion,
} from "./deletion-journal.ts";

const sessionFields =
  "account,csrf,expires,idle_until AS idleUntil,fresh_until AS freshUntil";
const freshSession = `SELECT 1 FROM pe_sessions
 WHERE account=? AND key=? AND expires>? AND idle_until>? AND fresh_until>?`;

export function d1Accounts(db: Database, journal?: Database): AccountStore {
  return {
    consumeFlow: (key, oldest) =>
      first<Flow>(
        db
          .prepare(
            `DELETE FROM pe_flows WHERE key=? AND started>? RETURNING
       started,nonce,verifier,return_to AS returnTo,session_key AS sessionKey,setup_key AS setupKey`,
          )
          .bind(key, oldest),
      ),
    async addFlow(key, flow, oldest) {
      const result = await db.batch<{ key: string }>([
        db
          .prepare(
            `DELETE FROM pe_flows WHERE key IN (
          SELECT key FROM pe_flows WHERE started<=? ORDER BY started LIMIT 32)`,
          )
          .bind(oldest),
        db
          .prepare(
            `INSERT INTO pe_flows(key,started,nonce,verifier,return_to,session_key,setup_key)
         SELECT ?,?,?,?,?,?,? WHERE (SELECT count(*) FROM pe_flows)<128 RETURNING key`,
          )
          .bind(
            key,
            flow.started,
            flow.nonce,
            flow.verifier,
            flow.returnTo,
            flow.sessionKey ?? null,
            flow.setupKey ?? null,
          ),
      ]);
      return Boolean(result[1]?.results[0]);
    },
    async identity(identity, create) {
      const lookup = db
        .prepare("SELECT id FROM pe_accounts WHERE identity=?")
        .bind(identity);
      if (!create) return (await first<{ id: string }>(lookup))?.id;
      const result = await db.batch<{ id: string }>([
        db
          .prepare(
            "INSERT INTO pe_accounts(id,identity) VALUES(?,?) ON CONFLICT(identity) DO NOTHING",
          )
          .bind(crypto.randomUUID(), identity),
        lookup,
      ]);
      return result[1]?.results[0]?.id;
    },
    active(key, now) {
      if (!key) return Promise.resolve(undefined);
      return first<Session>(
        db
          .prepare(
            `SELECT ${sessionFields}
        FROM pe_sessions WHERE key=? AND expires>? AND idle_until>? AND account IN
        (SELECT id FROM pe_accounts WHERE deleted_at IS NULL AND id=pe_sessions.account)`,
          )
          .bind(key, now, now),
      );
    },
    async signIn(identity, key, session, _now, setup) {
      // D1 batches are transactional. A failed session insert also rolls
      // back the new identity, including concurrent first sign-ins.
      const newAccount = crypto.randomUUID();
      const result = await db.batch<{ key: string }>([
        db
          .prepare(
            "INSERT INTO pe_accounts(id,identity) VALUES(?,?) ON CONFLICT(identity) DO NOTHING",
          )
          .bind(newAccount, identity),
        db
          .prepare(
            `INSERT INTO pe_sessions(key,account,csrf,expires,idle_until,fresh_until)
          SELECT ?,id,?,?,?,? FROM pe_accounts WHERE identity=? AND deleted_at IS NULL RETURNING key`,
          )
          .bind(
            key,
            session.csrf,
            session.expires,
            session.idleUntil,
            session.freshUntil,
            identity,
          ),
        ...(setup
          ? [
              db
                .prepare(
                  `INSERT INTO pe_setup_grants(session,account,secret,expires)
          SELECT ?,id,?,? FROM pe_accounts WHERE id=? AND identity=? AND deleted_at IS NULL`,
                )
                .bind(key, setup.secret, setup.expires, newAccount, identity),
            ]
          : []),
      ]);
      return Boolean(result[1]?.results[0]);
    },
    async startSession(key, session, previous, now) {
      const result = await db.batch<{ key: string }>([
        db
          .prepare(
            `INSERT INTO pe_sessions(key,account,csrf,expires,idle_until,fresh_until)
          SELECT ?,id,?,?,?,? FROM pe_accounts WHERE id=? AND deleted_at IS NULL AND
          (? IS NULL OR EXISTS (SELECT 1 FROM pe_sessions WHERE key=? AND account=pe_accounts.id
            AND expires>? AND idle_until>?)) RETURNING key`,
          )
          .bind(
            key,
            session.csrf,
            session.expires,
            session.idleUntil,
            session.freshUntil,
            session.account,
            previous ?? null,
            previous ?? null,
            now,
            now,
          ),
        db
          .prepare(
            "DELETE FROM pe_sessions WHERE key=? AND EXISTS (SELECT 1 FROM pe_sessions WHERE key=?)",
          )
          .bind(previous ?? null, key),
      ]);
      return Boolean(result[0]?.results[0]);
    },
    async touch(key, until) {
      await db
        .prepare(
          "UPDATE pe_sessions SET idle_until=min(expires,?) WHERE key=? AND idle_until<?",
        )
        .bind(until, key, until)
        .all();
    },
    async end(key) {
      await db.prepare("DELETE FROM pe_sessions WHERE key=?").bind(key).all();
    },
    async closeAccount(account, key, remove, now, proofId) {
      const proof = proofId
        ? ([
            account,
            key,
            now,
            now,
            proofId,
            account,
            key,
            remove ? "delete" : "revoke",
            now,
          ] as const)
        : ([account, key, now, now, now] as const);
      const authorized = proofId
        ? `SELECT 1 FROM pe_sessions WHERE account=? AND key=? AND expires>? AND idle_until>?
          AND EXISTS(SELECT 1 FROM pe_security_proofs WHERE id=? AND account=? AND session=? AND purpose=? AND expires>?)`
        : freshSession;
      if (!remove) {
        const result = await db.batch([
          db
            .prepare(
              `DELETE FROM pe_flows WHERE session_key IN (SELECT key FROM pe_sessions WHERE account=?)
            AND EXISTS (${authorized})`,
            )
            .bind(account, ...proof),
          db
            .prepare(
              `WITH authorized AS MATERIALIZED (${authorized})
          DELETE FROM pe_sessions WHERE account=? AND EXISTS (SELECT 1 FROM authorized) RETURNING key`,
            )
            .bind(...proof, account),
        ]);
        return Boolean(result[1]?.results.length);
      }
      const result = await db.batch([
        db
          .prepare(
            `UPDATE pe_accounts SET identity=NULL,deleted_at=?
        WHERE id=? AND deleted_at IS NULL AND EXISTS (${authorized}) RETURNING id`,
          )
          .bind(now, account, ...proof),
        ...[
          "DELETE FROM pe_flows WHERE session_key IN (SELECT key FROM pe_sessions WHERE account=?)",
          "DELETE FROM pe_sessions WHERE account=?",
          "DELETE FROM pe_passkeys WHERE account=?",
          "DELETE FROM pe_recovery WHERE account=?",
          "DELETE FROM pe_privacy_requests WHERE account=?",
        ].map((sql) =>
          db
            .prepare(
              sql +
                " AND EXISTS (SELECT 1 FROM pe_accounts WHERE id=? AND deleted_at=?)",
            )
            .bind(account, account, now),
        ),
      ]);
      const closed = Boolean(result[0]?.results[0]);
      if (closed && journal) {
        try {
          await recordDeletion(journal, account, now);
        } catch {
          // The account is closed, but deletion cannot be acknowledged until
          // its independent journal is durable. Scheduled cleanup retries it.
          throw new DeletionJournalUnavailable();
        }
      }
      return closed;
    },
    async receipts(account) {
      return (
        await db
          .prepare(
            `SELECT id,sha256,records,bytes FROM pe_transfers
        WHERE account=? ORDER BY id LIMIT 16`,
          )
          .bind(account)
          .all<Receipt>()
      ).results;
    },
    async transfer(account, id, access) {
      const permitted = `SELECT 1 FROM pe_accounts a WHERE a.id=? AND a.deleted_at IS NULL
        AND (? IS NULL OR EXISTS(SELECT 1 FROM pe_sessions s WHERE s.account=a.id AND s.key=? AND s.expires>? AND s.idle_until>?))`;
      const accessArgs = () => {
        const time = access?.now() ?? 0;
        return [
          account,
          access?.session ?? null,
          access?.session ?? null,
          time,
          time,
        ] as const;
      };
      const receipt = await first<Receipt>(
        db
          .prepare(
            `SELECT id,bytes FROM pe_transfers
        WHERE account=? AND id=? AND EXISTS (${permitted})`,
          )
          .bind(account, id, ...accessArgs()),
      );
      if (!receipt) return;
      let part = 0;
      return new ReadableStream<Uint8Array>(
        {
          async pull(controller) {
            const item = await first<{
              permitted: number;
              body: string | null;
            }>(
              db
                .prepare(
                  `SELECT EXISTS(${permitted}) AS permitted,
              (SELECT body FROM pe_transfer_parts WHERE account=? AND transfer=? AND part=?) AS body`,
                )
                .bind(...accessArgs(), account, id, part++),
            );
            if (!item?.permitted)
              controller.error(new Error("Transfer authorization ended"));
            else if (item.body !== null)
              controller.enqueue(new TextEncoder().encode(item.body));
            else controller.close();
          },
        },
        { highWaterMark: 0 },
      );
    },
    async saveTransfer(account, key, body, receipt, now) {
      const statements = [
        db
          .prepare(
            `INSERT INTO pe_transfers(account,id,sha256,records,bytes)
        SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM pe_accounts a JOIN pe_sessions s
          ON a.id=s.account WHERE a.id=? AND a.deleted_at IS NULL AND s.key=? AND s.expires>? AND s.idle_until>?)
        AND (SELECT count(*) FROM pe_transfers WHERE account=?)<16
        AND (SELECT coalesce(sum(bytes),0) FROM pe_transfers WHERE account=?)+?<=33554432
        ON CONFLICT(account,sha256) DO NOTHING`,
          )
          .bind(
            account,
            receipt.id,
            receipt.sha256,
            receipt.records,
            receipt.bytes,
            account,
            key,
            now,
            now,
            account,
            account,
            receipt.bytes,
          ),
      ];
      let part = 0;
      for (let offset = 0; offset < body.length;) {
        let next = Math.min(offset + 256 * 1024, body.length);
        const tail = body.charCodeAt(next - 1);
        if (next < body.length && tail >= 0xd800 && tail <= 0xdbff) next--;
        statements.push(
          db
            .prepare(
              `INSERT INTO pe_transfer_parts(account,transfer,part,body)
          SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM pe_transfers WHERE account=? AND id=?)`,
            )
            .bind(
              account,
              receipt.id,
              part++,
              body.slice(offset, next),
              account,
              receipt.id,
            ),
        );
        offset = next;
      }
      statements.push(
        db
          .prepare(
            `SELECT id,sha256,records,bytes FROM pe_transfers WHERE account=? AND sha256=?
        AND EXISTS (SELECT 1 FROM pe_accounts a JOIN pe_sessions s ON a.id=s.account WHERE
          a.id=? AND a.deleted_at IS NULL AND s.key=? AND s.expires>? AND s.idle_until>?)`,
          )
          .bind(account, receipt.sha256, account, key, now, now),
      );
      const saved = (await db.batch<Receipt>(statements)).at(-1)?.results[0];
      return saved && { receipt: saved, created: saved.id === receipt.id };
    },
  };
}

/** Closed accounts stop authorizing requests before bounded physical removal. */
export async function purgeClosedAccount(
  db: Database,
  now: number,
  account?: string,
  journal?: Database,
) {
  const target = await first<{ id: string; deleted_at: number }>(
    account
      ? db
          .prepare(
            "SELECT id,deleted_at FROM pe_accounts WHERE id=? AND deleted_at IS NOT NULL",
          )
          .bind(account)
      : db.prepare(
          "SELECT id,deleted_at FROM pe_accounts WHERE deleted_at IS NOT NULL ORDER BY deleted_at LIMIT 1",
        ),
  );
  const lifecycle = account
    ? []
    : [
        ...[
          "pe_security_challenges",
          "pe_security_proofs",
          "pe_setup_grants",
        ].map((table) =>
          db
            .prepare(
              `DELETE FROM ${table} WHERE expires<=? AND rowid IN (SELECT rowid FROM ${table} WHERE expires<=? ORDER BY expires LIMIT 100)`,
            )
            .bind(now, now),
        ),
        db
          .prepare(
            "DELETE FROM pe_sessions WHERE key IN (SELECT key FROM pe_sessions WHERE expires<=? ORDER BY expires LIMIT 100)",
          )
          .bind(now),
        db
          .prepare(
            `DELETE FROM pe_operations WHERE (account,event) IN (
      SELECT account,event FROM pe_operations WHERE created<=? ORDER BY created LIMIT 250)`,
          )
          .bind(now - 30 * 86_400_000),
      ];
  if (!target) {
    await db.batch(lifecycle);
    return false;
  }
  const a = target.id;
  // Never discard the last local tombstone until the separate journal is durable.
  if (journal) await recordDeletion(journal, a, target.deleted_at);
  await db.batch([
    ...lifecycle,
    db
      .prepare(
        "DELETE FROM pe_records WHERE account=? AND id IN (SELECT id FROM pe_records WHERE account=? LIMIT 250)",
      )
      .bind(a, a),
    db
      .prepare(
        "DELETE FROM pe_operations WHERE account=? AND event IN (SELECT event FROM pe_operations WHERE account=? LIMIT 250)",
      )
      .bind(a, a),
    db
      .prepare(
        "DELETE FROM pe_transfers WHERE account=? AND id IN (SELECT id FROM pe_transfers WHERE account=? LIMIT 1)",
      )
      .bind(a, a),
    db
      .prepare(
        `DELETE FROM pe_accounts WHERE id=? AND deleted_at IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM pe_records WHERE account=?)
      AND NOT EXISTS (SELECT 1 FROM pe_operations WHERE account=?)
      AND NOT EXISTS (SELECT 1 FROM pe_transfers WHERE account=?)`,
      )
      .bind(a, a, a, a),
  ]);
  return true;
}
