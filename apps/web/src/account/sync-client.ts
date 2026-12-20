import { canonical } from "../../../../packages/content-schema/src/serialization.ts";
import {
  batchSize,
  messageLimit,
  recordLimit,
  syncPath,
  syncVersion,
  type ChangePage,
  type Mutation,
  type Receipt,
  type RemoteRecord,
} from "../../../../infrastructure/sync/contracts.ts";
import { encodeBackup } from "../../../../packages/progress-engine/src/backup.ts";
import {
  stamp,
  type Row,
} from "../../../../packages/progress-engine/src/model.ts";
import { localProgress, changed } from "../progress/local.ts";
import {
  openVault,
  type Checkpoint,
  type Entry,
  type Pending,
  type Position,
} from "./sync-vault.ts";

export type SyncSession = { account: string; csrf: string };
type Vault = Awaited<ReturnType<typeof openVault>>;
const encoder = new TextEncoder();
const maximumRounds = 5;

export class SyncWaiting extends Error {
  readonly until: number;
  constructor(header: string | null, now = Date.now()) {
    super("waiting");
    const seconds = header && /^\d+$/u.test(header) ? Number(header) : NaN;
    const date = header && !Number.isFinite(seconds) ? Date.parse(header) : NaN;
    const wait = Number.isFinite(seconds)
      ? seconds * 1000
      : Number.isFinite(date)
        ? date - now
        : 30_000;
    this.until = now + Math.min(24 * 60 * 60 * 1000, Math.max(1000, wait));
  }
}

function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
  });
}

async function rpc<T>(
  session: SyncSession,
  route: string,
  body: object,
  signal: AbortSignal,
) {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    if (!navigator.onLine) throw new Error("offline");
    const result = await fetch(syncPath + route, {
      method: "POST",
      mode: "same-origin",
      cache: "no-store",
      signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      headers: {
        "Content-Type": "application/json",
        "X-Account-CSRF": session.csrf,
        "X-Account-Target": session.account,
      },
      body: JSON.stringify({
        ...body,
        version: syncVersion,
        confirm: true,
        retry: attempt,
      }),
    }).catch((error: unknown) => {
      signal.throwIfAborted();
      if (attempt >= 2 || !navigator.onLine)
        throw new Error(navigator.onLine ? "service" : "offline", {
          cause: error,
        });
      return undefined;
    });
    if (result?.ok) return (await result.json()) as T;
    if (result) {
      const data = (await result
        .json()
        .catch(() => ({ error: "service" }))) as { error: string };
      if (result.status === 429)
        throw new SyncWaiting(result.headers.get("Retry-After"));
      if (
        result.status === 401 ||
        (result.status === 409 && data.error === "target")
      )
        throw new Error("session");
      if (
        result.status === 503 &&
        (attempt === 2 || result.headers.has("Retry-After"))
      )
        throw new SyncWaiting(result.headers.get("Retry-After"));
      if (result.status !== 503) throw new Error(data.error);
    }
    const jitter = crypto.getRandomValues(new Uint16Array(1))[0]! % 125;
    await delay(250 * 2 ** attempt + jitter, signal);
  }
}

async function lease<T>(
  session: SyncSession,
  operation: (vault: Vault) => Promise<T>,
) {
  const vault = await openVault(session.account);
  try {
    return await vault.lease(() => operation(vault));
  } finally {
    vault.close();
  }
}

function payload(row: Row | null, entry?: Entry) {
  if (row?.kind === "profile" || row?.kind === "tombstone" || entry?.conflict)
    return undefined;
  const serialized = canonical(row);
  if (
    entry?.ignored === serialized ||
    (entry?.remote &&
      entry.base >= entry.remote.version &&
      canonical(entry.remote.record) === serialized)
  )
    return undefined;
  const bytes = encoder.encode(serialized).length;
  if (bytes > recordLimit) throw new Error("capacity");
  return bytes;
}

export async function synchronize(session: SyncSession, signal: AbortSignal) {
  return lease(session, async (vault) => {
    const progress = await localProgress();
    const journal = progress.store.journal;
    if (!journal) throw new Error("storage");
    const saved = await vault.checkpoint();
    let state: Checkpoint;
    const generation = await journal.generation();
    if (!saved || saved.generation !== generation) {
      const origin = await journal.enable();
      state = {
        generation: origin.generation,
        cursor: 0,
        journal: origin.sequence,
        seed: null,
        seeded: false,
      };
      await vault.save(state);
    } else state = saved;
    let more = false;
    for (let round = 0; round < maximumRounds; round++) {
      signal.throwIfAborted();
      if ((await journal.generation()) !== state.generation)
        throw new Error("storage");
      let pending: Pending | undefined = state.pending;
      if (!pending) {
        const page = state.seeded
          ? await journal.changes(state.journal, batchSize)
          : await journal.seed(state.seed, batchSize);
        const next: Position = {
          seeded: state.seeded,
          seed: state.seed,
          journal: state.journal,
        };
        const events: Mutation[] = [];
        let bytes = 128;
        let consumed = 0;
        for (const item of page.records) {
          const row = "row" in item ? item.row : item;
          const previous = await vault.get(item.id);
          const entry =
            previous?.generation === state.generation
              ? previous
              : previous?.conflict
                ? { ...previous, base: 0, ignored: undefined }
                : undefined;
          const size = payload(row, entry);
          if (size !== undefined) {
            if (bytes + size + 320 > messageLimit) break;
            bytes += size + 320;
            events.push({
              event: crypto.randomUUID(),
              id: item.id,
              base: entry?.base ?? 0,
              record: row,
            });
          }
          consumed++;
          if ("row" in item) next.journal = item.sequence;
          else next.seed = item.id;
        }
        more = page.more || consumed < page.records.length;
        if (!more) next.seeded = true;
        state = { ...state, ...(events.length ? {} : next) };
        if (events.length) state.pending = pending = { events, next };
        await vault.save(state);
      } else more = true;
      if (pending) {
        const reply = await rpc<{ receipts: Receipt[] }>(
          session,
          "push",
          { events: pending.events },
          signal,
        );
        signal.throwIfAborted();
        const accepted = await vault.accept(state, pending, reply.receipts);
        state = accepted.state;
        if (accepted.capacity) throw new Error("capacity");
      }
      const account = await rpc<ChangePage>(
        session,
        "pull",
        { cursor: state.cursor },
        signal,
      );
      signal.throwIfAborted();
      await vault.apply(account, state);
      state.cursor = account.cursor;
      more ||= account.more;
      if (!more) break;
    }
    return { more, conflicts: await vault.conflicts() };
  });
}

export async function resolveConflict(
  session: SyncSession,
  entry: Entry,
  retainDevice: boolean,
  signal: AbortSignal,
) {
  return lease(session, async (vault) => {
    const current = await vault.get(entry.id);
    if (!current?.conflict || current.conflictVersion !== entry.conflictVersion)
      throw new Error("conflict");
    const progress = await localProgress();
    const generation = await progress.store.journal?.generation();
    if (!generation) throw new Error("storage");
    const row = (await progress.get(entry.id)) ?? null;
    if (!retainDevice)
      await vault.keepAccount(entry.id, canonical(row), generation);
    else {
      const state = await vault.checkpoint();
      if (!state || state.pending || state.generation !== generation)
        throw new Error("busy");
      if (payload(row) === undefined) throw new Error("record");
      const next = {
        journal: state.journal,
        seed: state.seed,
        seeded: state.seeded,
      };
      const pending = {
        events: [
          {
            event: crypto.randomUUID(),
            id: entry.id,
            base: current.conflictVersion!,
            record: row,
          },
        ],
        next,
      };
      await vault.save({ ...state, pending });
      const reply = await rpc<{ receipts: Receipt[] }>(
        session,
        "push",
        { events: pending.events },
        signal,
      );
      const result = await vault.accept(state, pending, reply.receipts);
      if (result.capacity) throw new Error("capacity");
    }
    return vault.conflicts();
  });
}

export async function readSyncStatus(session: SyncSession) {
  const vault = await openVault(session.account);
  try {
    return await vault.conflicts();
  } finally {
    vault.close();
  }
}

async function readCloudSnapshot(
  vault: Vault,
  session: SyncSession,
  signal: AbortSignal,
) {
  let position = await vault.exportPosition();
  for (let count = 0; count < 12 && !position?.complete; count++) {
    let page: ChangePage;
    try {
      page = await rpc<ChangePage>(
        session,
        "export",
        {
          cursor: position?.cursor ?? 0,
          snapshot: position?.snapshot,
        },
        signal,
      );
    } catch (error) {
      if (error instanceof Error && error.message === "snapshot-changed")
        await vault.clearExport();
      throw error;
    }
    signal.throwIfAborted();
    position = await vault.exportPage(page);
  }
  return position?.complete ? vault.exportRows() : undefined;
}

function backupRows(records: RemoteRecord[], account: string): Row[] {
  // Sync tombstones carry a server cursor rather than a device timestamp.
  const deletion = stamp({}, 0, "UTC");
  return records.map(
    ({ id, record }) =>
      record ?? {
        ...deletion,
        kind: "tombstone",
        id: "t:" + id,
        removed: id,
        generation: account,
      },
  );
}

export async function downloadAccount(
  session: SyncSession,
  signal: AbortSignal,
) {
  return lease(session, async (vault) => {
    const snapshot = await readCloudSnapshot(vault, session, signal);
    if (!snapshot) return false;
    const encoded = await encodeBackup(backupRows(snapshot, session.account));
    signal.throwIfAborted();
    const url = URL.createObjectURL(
      new Blob([encoded], { type: "application/x-ndjson" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "project-everyone-synced.jsonl";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
    await vault.clearExport();
    return true;
  });
}

export async function restoreAccount(
  session: SyncSession,
  signal: AbortSignal,
) {
  return lease(session, async (vault) => {
    const records = await readCloudSnapshot(vault, session, signal);
    if (!records) return false;
    signal.throwIfAborted();
    const progress = await localProgress();
    const generation = await progress.store.journal?.generation();
    if (!generation) throw new Error("storage");
    await progress.importRows(
      backupRows(records, session.account),
      false,
      signal,
    );
    await vault.restored(records, generation);
    await vault.clearExport();
    changed();
    return true;
  });
}
