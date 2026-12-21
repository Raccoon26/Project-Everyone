import { first, type Database } from "./db.ts";

export const accountId = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(value);

export class DeletionJournalUnavailable extends Error {}

export async function recordDeletion(
  journal: Database,
  account: string,
  deletedAt: number,
) {
  if (!accountId(account) || !Number.isSafeInteger(deletedAt) || deletedAt < 0)
    throw new Error("Invalid deletion record");
  await journal
    .prepare(
      `INSERT INTO pe_deletion_journal(account,deleted_at) VALUES(?,?)
       ON CONFLICT(account) DO UPDATE SET deleted_at=min(deleted_at,excluded.deleted_at)`,
    )
    .bind(account, deletedAt)
    .all();
}

export async function restoreGate(primary: Database, journal: Database) {
  if (primary === journal) throw new Error("Separate journal required");
  const gate = await first<{ epoch: number; state: string }>(
    journal.prepare(
      `SELECT epoch,state FROM pe_restore_gate WHERE slot=1 AND
       NOT EXISTS (SELECT 1 FROM sqlite_master WHERE name='pe_accounts')`,
    ),
  );
  if (!gate) throw new Error("Separate journal not initialized");
  const marker = await first<{ epoch: number }>(
    primary.prepare("SELECT epoch FROM pe_restore_epoch WHERE slot=1"),
  );
  return {
    ...gate,
    ready: gate.state === "ready" && marker?.epoch === gate.epoch,
  };
}

export async function beginRestore(journal: Database) {
  const next = await first<{ epoch: number }>(
    journal.prepare(
      "UPDATE pe_restore_gate SET state='maintenance',epoch=epoch+1 WHERE slot=1 AND state='ready' RETURNING epoch",
    ),
  );
  if (!next) throw new Error("Restore is already in maintenance");
  return next.epoch;
}

export async function requireMaintenance(journal: Database, epoch: number) {
  const gate = await first(
    journal
      .prepare(
        "SELECT 1 FROM pe_restore_gate WHERE slot=1 AND state='maintenance' AND epoch=?",
      )
      .bind(epoch),
  );
  if (!gate) throw new Error("Restore maintenance authorization missing");
}

export async function* deletionRecords(journal: Database) {
  let after = "";
  for (;;) {
    const page = (
      await journal
        .prepare(
          "SELECT account,deleted_at FROM pe_deletion_journal WHERE account>? ORDER BY account LIMIT 250",
        )
        .bind(after)
        .all<{ account: string; deleted_at: number }>()
    ).results;
    if (!page.length) return;
    for (const row of page) yield row;
    after = page.at(-1)!.account;
  }
}
