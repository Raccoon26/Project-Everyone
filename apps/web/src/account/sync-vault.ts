import type {
  ChangePage,
  Mutation,
  Receipt,
  RemoteRecord,
} from "../../../../infrastructure/sync/contracts.ts";

export type Position = {
  seeded: boolean;
  seed: string | null;
  journal: number;
};
export type Pending = { events: Mutation[]; next: Position };
export type Checkpoint = Position & {
  generation: string;
  cursor: number;
  pending?: Pending;
};
export type Entry = {
  id: string;
  base: number;
  generation?: string;
  remote?: RemoteRecord;
  conflict?: Mutation;
  conflictVersion?: number;
  ignored?: string;
};
export type ExportPosition = {
  cursor: number;
  snapshot: number;
  complete: boolean;
};

function request<T>(input: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    input.onsuccess = () => resolve(input.result);
    input.onerror = () => reject(input.error);
  });
}

const vaultName = (account: string) =>
  "project-everyone-account-sync:" + account;

export async function forgetVault(account: string) {
  await request(indexedDB.deleteDatabase(vaultName(account)));
}

export async function openVault(account: string) {
  const open = indexedDB.open(vaultName(account), 2);
  open.onupgradeneeded = () => {
    if (!open.result.objectStoreNames.contains("metadata")) {
      open.result.createObjectStore("metadata");
      const entries = open.result.createObjectStore("entries", {
        keyPath: "id",
      });
      entries.createIndex("conflicts", "conflictVersion");
    }
    open.result.createObjectStore("export", { keyPath: "id" });
  };
  const db = await request(open);
  db.onversionchange = () => db.close();
  async function transaction<T>(
    write: boolean,
    operation: (
      entries: IDBObjectStore,
      metadata: IDBObjectStore,
      exported: IDBObjectStore,
    ) => Promise<T>,
  ) {
    const tx = db.transaction(
      ["entries", "metadata", "export"],
      write ? "readwrite" : "readonly",
    );
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () =>
        reject(
          tx.error ?? new DOMException("Transaction aborted", "AbortError"),
        );
    });
    void done.catch(() => undefined);
    try {
      const result = await operation(
        tx.objectStore("entries"),
        tx.objectStore("metadata"),
        tx.objectStore("export"),
      );
      await done;
      return result;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* The transaction already finished. */
      }
      await done.catch(() => undefined);
      throw error;
    }
  }
  return {
    close: () => db.close(),
    exportPosition: () =>
      transaction(false, (_, meta) =>
        request<ExportPosition | undefined>(meta.get("export-position")),
      ),
    async exportPage(page: ChangePage) {
      const position = {
        cursor: page.cursor,
        snapshot: page.snapshot,
        complete: !page.more,
      };
      await transaction(true, async (_, meta, entries) => {
        for (const item of page.records) await request(entries.put(item));
        await request(meta.put(position, "export-position"));
      });
      return position;
    },
    exportRows: () =>
      transaction(false, (_, __, entries) =>
        request<RemoteRecord[]>(entries.getAll()),
      ),
    async clearExport() {
      await transaction(true, async (_, meta, entries) => {
        await request(entries.clear());
        await request(meta.delete("export-position"));
      });
    },
    async lease<T>(operation: () => Promise<T>) {
      const token = crypto.randomUUID();
      await transaction(true, async (_, meta) => {
        const lock = await request<
          { token: string; expires: number } | undefined
        >(meta.get("lease"));
        if (lock && lock.expires > Date.now()) throw new Error("busy");
        await request(
          meta.put({ token, expires: Date.now() + 120_000 }, "lease"),
        );
      });
      try {
        return await operation();
      } finally {
        await transaction(true, async (_, meta) => {
          const lock = await request<{ token: string } | undefined>(
            meta.get("lease"),
          );
          if (lock?.token === token) await request(meta.delete("lease"));
        });
      }
    },
    checkpoint: () =>
      transaction(false, (_, meta) =>
        request<Checkpoint | undefined>(meta.get("checkpoint")),
      ),
    async save(state: Checkpoint) {
      await transaction(true, async (_, meta) => {
        await request(meta.put(state, "checkpoint"));
      });
    },
    get: (id: string) =>
      transaction(false, (entries) =>
        request<Entry | undefined>(entries.get(id)),
      ),
    async accept(state: Checkpoint, pending: Pending, receipts: Receipt[]) {
      return transaction(true, async (entries, meta) => {
        const next: Checkpoint = {
          ...state,
          ...pending.next,
          pending: undefined,
        };
        const replies = new Map(receipts.map((reply) => [reply.event, reply]));
        let capacity = false;
        for (const event of pending.events) {
          const result = replies.get(event.event);
          if (!result) throw new Error("service");
          const row = (await request<Entry | undefined>(
            entries.get(event.id),
          )) ?? { id: event.id, base: 0 };
          if (result.status === "applied" || result.status === "same") {
            row.base = result.version;
            row.generation = state.generation;
            delete row.conflict;
            delete row.conflictVersion;
            delete row.ignored;
          } else {
            capacity ||= result.status === "capacity";
            row.conflict = event;
            row.conflictVersion = result.version;
          }
          await request(entries.put(row));
        }
        await request(meta.put(next, "checkpoint"));
        return { state: next, capacity };
      });
    },
    async apply(page: ChangePage, state: Checkpoint) {
      await transaction(true, async (entries, meta) => {
        for (const remote of page.records) {
          const row = (await request<Entry | undefined>(
            entries.get(remote.id),
          )) ?? { id: remote.id, base: 0 };
          if (!row.remote || row.remote.version < remote.version) {
            await request(entries.put({ ...row, remote }));
          }
        }
        await request(
          meta.put({ ...state, cursor: page.cursor }, "checkpoint"),
        );
      });
    },
    conflicts: () =>
      transaction(false, (entries) =>
        request<Entry[]>(entries.index("conflicts").getAll(undefined, 40)),
      ),
    async keepAccount(id: string, ignored: string, generation: string) {
      await transaction(true, async (entries) => {
        const row = await request<Entry | undefined>(entries.get(id));
        if (!row || row.conflictVersion === undefined) return;
        row.base = row.remote?.version ?? row.conflictVersion;
        row.ignored = ignored;
        row.generation = generation;
        delete row.conflict;
        delete row.conflictVersion;
        await request(entries.put(row));
      });
    },
    async restored(records: RemoteRecord[], generation: string) {
      await transaction(true, async (entries) => {
        for (const remote of records) {
          const row = (await request<Entry | undefined>(
            entries.get(remote.id),
          )) ?? { id: remote.id, base: 0 };
          if (
            !row.conflict &&
            (!row.remote || row.remote.version <= remote.version)
          )
            await request(
              entries.put({ ...row, remote, base: remote.version, generation }),
            );
        }
      });
    },
  };
}
