import {
  deletionRecords,
  recordDeletion,
  requireMaintenance,
} from "./deletion-journal.ts";
import { first, type Database } from "./db.ts";
import { purgeClosedAccount } from "./account-repository.ts";

/** Caller has stopped account traffic and drained in-flight requests before restoring. */
export async function reconcileRestore(
  primary: Database,
  journal: Database,
  epoch: number,
  now: number,
) {
  await requireMaintenance(journal, epoch);
  // No restored session, challenge or revoked authenticator can authorize
  // an action. Without a separate key history, restored credentials are reset.
  for (const table of [
    "pe_flows",
    "pe_sessions",
    "pe_passkeys",
    "pe_recovery",
  ]) {
    for (;;) {
      const removed = await primary
        .prepare(
          `DELETE FROM ${table} WHERE rowid IN (SELECT rowid FROM ${table} LIMIT 250) RETURNING rowid`,
        )
        .all();
      if (!removed.results.length) break;
    }
  }
  let examined = 0;
  let removed = 0;
  for await (const item of deletionRecords(journal)) {
    examined++;
    const closed = await first(
      primary
        .prepare(
          "UPDATE pe_accounts SET identity=NULL,deleted_at=? WHERE id=? RETURNING id",
        )
        .bind(item.deleted_at, item.account),
    );
    if (!closed) continue;
    while (await purgeClosedAccount(primary, now, item.account, journal)) {
      // Purge bounded batches, including transferred and synchronized data.
    }
    removed++;
  }
  // A request acknowledged only locally before an interrupted journal write
  // is still logically closed in this database. Preserve its deletion record.
  for (;;) {
    const closed = (
      await primary
        .prepare(
          "SELECT id,deleted_at FROM pe_accounts WHERE deleted_at IS NOT NULL LIMIT 100",
        )
        .all<{ id: string; deleted_at: number }>()
    ).results;
    if (!closed.length) break;
    for (const item of closed) {
      await recordDeletion(journal, item.id, item.deleted_at);
      while (await purgeClosedAccount(primary, now, item.id, journal)) {
        // Finish the retained local deletion before activation.
      }
    }
  }
  await requireMaintenance(journal, epoch);
  await primary
    .prepare("UPDATE pe_restore_epoch SET epoch=? WHERE slot=1")
    .bind(epoch)
    .all();
  return { examined, removed, epoch };
}

/** Separate, explicit activation after the operator checks reconciliation. */
export async function finishRestore(
  primary: Database,
  journal: Database,
  epoch: number,
) {
  await requireMaintenance(journal, epoch);
  const marker = await first<{ epoch: number }>(
    primary.prepare("SELECT epoch FROM pe_restore_epoch WHERE slot=1"),
  );
  if (marker?.epoch !== epoch)
    throw new Error("Restore reconciliation missing");
  for await (const item of deletionRecords(journal))
    if (
      await first(
        primary
          .prepare("SELECT 1 FROM pe_accounts WHERE id=?")
          .bind(item.account),
      )
    )
      throw new Error("Deleted account remains");
  if (
    await first(
      primary.prepare(
        `SELECT 1 WHERE EXISTS(SELECT 1 FROM pe_sessions)
        OR EXISTS(SELECT 1 FROM pe_flows) OR EXISTS(SELECT 1 FROM pe_passkeys)
        OR EXISTS(SELECT 1 FROM pe_recovery)`,
      ),
    )
  )
    throw new Error("Restored authentication state remains");
  const changed = await first(
    journal
      .prepare(
        "UPDATE pe_restore_gate SET state='ready' WHERE slot=1 AND state='maintenance' AND epoch=? RETURNING epoch",
      )
      .bind(epoch),
  );
  if (!changed) throw new Error("Restore activation conflict");
}
