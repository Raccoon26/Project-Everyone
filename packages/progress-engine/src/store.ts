import { rows, type Kind, type Row } from "./model.ts";

export type OrderKey = [string, string, number, string];
export class Conflict extends Error {}
type Index =
  "byKind" | "byScope" | "byTerm" | "bySession" | "byContent" | "byDue";
export type Search = {
  kind?: Kind;
  scope?: string;
  term?: string;
  session?: string;
  content?: string;
  from?: string;
  to?: string;
  after?: OrderKey;
  limit?: number;
  ascending?: boolean;
  filter?: (row: Row) => boolean;
  due?: { after?: number; through: number };
};
type Entry = { id: string; row: Row } & Record<Index, OrderKey[]>;
export const metrics = [
  "milliseconds",
  "sessions",
  "completed",
  "attempts",
  "generated",
  "correct",
  "partial",
  "incorrect",
  "unscored",
  "assisted",
  "earned",
  "maximum",
  "scored",
  "ratio",
] as const;
export type Counts = Record<(typeof metrics)[number], number>;
export type Daily = { id: string; day: string; scope: string; counts: Counts };
export type DeviceChange = { id: string; row: Row | null; sequence: number };
export interface DeviceJournal {
  enable(): Promise<{ generation: string; sequence: number }>;
  generation(): Promise<string>;
  seed(
    after: string | null,
    limit: number,
  ): Promise<{ records: Row[]; more: boolean }>;
  changes(
    after: number,
    limit: number,
  ): Promise<{ records: DeviceChange[]; more: boolean }>;
}
export interface Transaction {
  get(id: string): Promise<Row | undefined>;
  pageRows(
    after: string | undefined,
    limit: number,
    bytes: number,
  ): Promise<Row[]>;
  backup: {
    get<T>(key: string): Promise<T | undefined>;
    put(key: string, value: unknown): Promise<void>;
    clear(prefix: string): Promise<void>;
    page<T>(
      prefix: string,
      after?: string,
    ): Promise<{ key: string; value: T }[]>;
  };
  query(search: Search): Promise<{ records: Row[]; next?: OrderKey }>;
  countDue(
    through: number,
    scope?: string,
    kind?: Kind,
    after?: number,
  ): Promise<number>;
  put(row: Row): Promise<void>;
  remove(id: string): Promise<void>;
  countReviewEvents(
    from?: string,
    to?: string,
    outcome?: "self" | "objective",
  ): Promise<number>;
  meta<T>(key: string): Promise<T | undefined>;
  setMeta(key: string, value: unknown): Promise<void>;
  daily(id: string): Promise<Daily | undefined>;
  dailyRange(scope: string, from: string, to: string): Promise<Daily[]>;
  saveDaily(daily: Daily): Promise<void>;
  clear(): Promise<void>;
}
export interface Store {
  readonly persistent: boolean;
  readonly journal?: DeviceJournal;
  transaction<T>(
    write: boolean,
    fn: (tx: Transaction) => Promise<T>,
  ): Promise<T>;
  close(): void;
}
export const databaseVersion = 5;
export const databaseName = "project-everyone-progress";
const tables = [
  "records",
  "daily",
  "metadata",
  "sync-dirty",
  "backup-work",
] as const;
const backupRange = (prefix: string, after?: string) =>
  IDBKeyRange.bound(
    after ?? prefix,
    prefix + "\uffff",
    after !== undefined,
    true,
  );
const trackSyncKey = "sync-device-journal-v1";
const indexes: Index[] = [
  "byKind",
  "byScope",
  "byTerm",
  "bySession",
  "byContent",
  "byDue",
];
const firstDay = "0000-01-01",
  lastDay = "9999-12-31";
export const normalizeWord = (value: string) =>
  value.normalize("NFKC").toLowerCase().trim();
const duePrefix = (scope?: string, kind?: Kind) =>
  (kind ?? "") + "|" + (scope ?? "");
const dueBounds = (
  end: number,
  scope?: string,
  kind?: Kind,
  start = 0,
): [OrderKey, OrderKey] => {
  const prefix = duePrefix(scope, kind);
  return [
    [prefix, firstDay, start, ""],
    [prefix, firstDay, end, "~"],
  ];
};
export function scopes(row: Row) {
  const context = row.context;
  return Object.entries({
    discipline: context.discipline,
    topic: context.topic?.id,
    course: context.course?.id,
    unit: context.unit?.id,
    curriculum: context.curriculum?.id,
    exam: context.exam?.id,
    country: context.country,
    subdivision: context.subdivision,
    pathway: row.kind === "learning-path-revision" ? row.path : undefined,
    year: context.year,
    level: context.level,
    difficulty: context.difficulty,
    type: context.questionType,
    status:
      row.kind === "attempt" || row.kind === "evaluation"
        ? row.result.status
        : undefined,
    state:
      row.kind === "reading"
        ? row.review
          ? "review"
          : row.completed === row.content.revision
            ? "complete"
            : "reading"
        : undefined,
    reviewReason: row.kind === "review-item" ? row.reason : undefined,
    reviewControl:
      row.kind === "review-item" || row.kind === "review-card"
        ? row.control
        : undefined,
    reviewPhase:
      row.kind === "review-card"
        ? row.schedule.reviewCount
          ? "returning"
          : "new"
        : undefined,
    reviewMode:
      row.kind === "attempt"
        ? row.review?.mode
        : row.kind === "review-event" && row.outcome.kind === "objective"
          ? row.outcome.mode
          : undefined,
  }).flatMap(([key, value]) =>
    value === undefined ? [] : [key + "=" + value],
  );
}
export function words(value: string) {
  return [
    ...new Set(normalizeWord(value).match(/[\p{L}\p{N}\p{M}:-]{1,64}/gu) ?? []),
  ];
}
function indexRow(row: Row): Entry {
  const { id, day, at, kind } = row;
  const order = (prefix: string): OrderKey => [prefix, day, at, id];
  const labeled =
    row.kind === "note" || row.kind === "bookmark" || row.kind === "goal";
  const terms = words(
    [
      row.content?.id,
      row.context.discipline,
      row.context.course?.id,
      row.context.unit?.id,
      labeled ? row.title : undefined,
      row.kind === "note" ? row.body : undefined,
      row.kind === "note" || row.kind === "bookmark"
        ? row.tags.join(" ")
        : undefined,
    ]
      .filter(Boolean)
      .join(" "),
  );
  const scope = scopes(row);
  if (row.kind === "study-task" || row.kind === "plan-event")
    scope.push("plan=" + row.plan);
  const links =
    row.kind === "review-item"
      ? [row.sourceAttempt]
      : row.kind === "review-card"
        ? [...row.decks, row.linked]
        : row.kind === "review-event"
          ? [
              row.item,
              row.outcome.kind === "objective"
                ? row.outcome.attempt
                : undefined,
            ]
          : [];
  scope.push(
    ...links
      .filter((key): key is string => Boolean(key))
      .map((key) => "review-link=" + key),
  );
  if (row.kind === "review-event")
    scope.push("review-outcome=" + row.outcome.kind);
  if (row.kind === "note" || row.kind === "bookmark") {
    for (const tag of row.tags) scope.push("tag=" + normalizeWord(tag));
  }
  if (row.kind === "bookmark" && row.folder)
    scope.push("folder=" + normalizeWord(row.folder));
  return {
    id,
    row,
    byKind: [order(kind), order("")],
    byScope: [...new Set(scope)].map(order),
    byTerm: terms.map(order),
    bySession: row.sessionId ? [order(row.sessionId)] : [],
    byContent: row.content ? [order(row.content.id)] : [],
    byDue:
      ((row.kind === "review-item" &&
        (row.reason !== "resolved" || row.manual)) ||
        row.kind === "review-card") &&
      row.control === "active"
        ? [undefined, ...new Set(scope)].flatMap((facet) =>
            [undefined, kind].map((type): OrderKey => [
              duePrefix(facet, type),
              firstDay,
              row.schedule.dueAt,
              id,
            ]),
          )
        : [],
  };
}
function scan(search: Search) {
  const [index, prefix]: [Index, string] = search.due
    ? ["byDue", duePrefix(search.scope, search.kind)]
    : search.session
      ? ["bySession", search.session]
      : search.content
        ? ["byContent", search.content]
        : search.term
          ? ["byTerm", normalizeWord(search.term)]
          : search.scope
            ? ["byScope", search.scope]
            : ["byKind", search.kind ?? ""];
  const [low, high]: [OrderKey, OrderKey] = search.due
    ? dueBounds(search.due.through, search.scope, search.kind, search.due.after)
    : [
        [prefix, search.from ?? firstDay, 0, ""],
        [prefix, search.to ?? lastDay, Number.MAX_SAFE_INTEGER, "~"],
      ];
  const matches = (row: Row) =>
    (!search.kind || row.kind === search.kind) &&
    (!search.scope ||
      index === "byScope" ||
      index === "byDue" ||
      scopes(row).includes(search.scope) ||
      (row.kind === "bookmark" &&
        row.folder &&
        "folder=" + normalizeWord(row.folder) === search.scope) ||
      ((row.kind === "note" || row.kind === "bookmark") &&
        row.tags.some(
          (tag) => "tag=" + normalizeWord(tag) === search.scope,
        ))) &&
    (!search.filter || search.filter(row));
  return {
    index,
    low,
    high,
    matches,
    limit: Math.max(1, Math.min(search.limit ?? 50, 2000)),
  };
}
function compare(a: OrderKey, b: OrderKey) {
  for (const i of [0, 1, 2, 3] as const)
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
}
function result(seen: { row: Row; value: OrderKey }[], limit: number) {
  const page = seen.slice(0, limit);
  return {
    records: page.map(({ row }) => row),
    next: seen.length > limit ? page.at(-1)!.value : undefined,
  };
}
function request<T>(work: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    work.onsuccess = () => resolve(work.result);
    work.onerror = () => reject(work.error);
  });
}
function completed(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () =>
      reject(
        tx.error ??
          new DOMException("Storage transaction aborted", "AbortError"),
      );
    tx.onerror = () =>
      reject(
        tx.error ??
          new DOMException("Storage transaction failed", "UnknownError"),
      );
  });
}
function schema(db: IDBDatabase, tx: IDBTransaction, oldVersion: number) {
  const existing = db.objectStoreNames.contains("records");
  const records = existing
    ? tx.objectStore("records")
    : db.createObjectStore("records", { keyPath: "id" });
  for (const index of indexes)
    if (!records.indexNames.contains(index))
      records.createIndex(index, index, { multiEntry: true });
  if (!db.objectStoreNames.contains("daily")) {
    const values = db.createObjectStore("daily", { keyPath: "id" });
    values.createIndex("byScope", ["scope", "day"]);
  }
  if (!db.objectStoreNames.contains("metadata"))
    db.createObjectStore("metadata");
  if (!db.objectStoreNames.contains("backup-work"))
    db.createObjectStore("backup-work", { keyPath: "key" });
  if (!db.objectStoreNames.contains("sync-dirty"))
    db.createObjectStore("sync-dirty", {
      keyPath: "sequence",
      autoIncrement: true,
    }).createIndex("id", "id", { unique: true });
  if (oldVersion === 1 && existing) {
    tx.objectStore("metadata").put(true, "rebuild");
    const upgrade = records.openCursor();
    upgrade.onsuccess = () => {
      const cursor = upgrade.result;
      if (!cursor) return;
      const parsed = rows.safeParse(cursor.value.row ?? cursor.value);
      if (!parsed.success || parsed.data.id !== cursor.primaryKey) {
        tx.abort();
        return;
      }
      cursor.update(indexRow(parsed.data));
      cursor.continue();
    };
  }
}

function boundedPage<T>(
  store: IDBObjectStore,
  range: IDBKeyRange | undefined,
  limit: number,
  bytes: number,
  payload: (entry: T) => unknown,
) {
  return new Promise<T[]>((resolve, reject) => {
    const pending = store.openCursor(range);
    const result: T[] = [];
    let size = 0;
    pending.onerror = () => reject(pending.error);
    pending.onsuccess = () => {
      const cursor = pending.result;
      if (!cursor) {
        resolve(result);
        return;
      }
      const entry = cursor.value as T;
      // Three bytes per UTF-16 code unit is a conservative bound on encoded JSON.
      size += JSON.stringify(payload(entry)).length * 3 + 1;
      if (result.length && size > bytes) {
        resolve(result);
        return;
      }
      result.push(entry);
      if (result.length === limit) {
        resolve(result);
        return;
      }
      cursor.continue();
    };
  });
}
export async function indexedStore(
  name = databaseName,
  factory: IDBFactory = globalThis.indexedDB,
): Promise<Store> {
  if (!factory)
    throw new DOMException("Storage unavailable", "NotSupportedError");
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const opening = factory.open(name, databaseVersion);
    let blocked = false;
    opening.onblocked = () => {
      blocked = true;
      reject(
        new DOMException(
          "Close other study tabs and try again",
          "InvalidStateError",
        ),
      );
    };
    opening.onupgradeneeded = (event) =>
      schema(opening.result, opening.transaction!, event.oldVersion);
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      if (blocked) opening.result.close();
      else resolve(opening.result);
    };
  });
  db.onversionchange = () => db.close();
  type Dirty = { id: string; sequence: number };
  const journal: DeviceJournal = {
    async enable() {
      const tx = db.transaction(["metadata", "sync-dirty"], "readwrite");
      const done = completed(tx);
      const data = tx.objectStore("metadata");
      const [generation, cursor] = await Promise.all([
        request<string>(data.get("generation")),
        request(tx.objectStore("sync-dirty").openKeyCursor(null, "prev")),
        request(data.put(true, trackSyncKey)),
      ]);
      await done;
      return { generation, sequence: Number(cursor?.key ?? 0) };
    },
    generation: () =>
      request<string>(
        db.transaction("metadata").objectStore("metadata").get("generation"),
      ),
    async seed(after, limit) {
      const entries = await request<Entry[]>(
        db
          .transaction("records")
          .objectStore("records")
          .getAll(
            after === null ? undefined : IDBKeyRange.lowerBound(after, true),
            limit + 1,
          ),
      );
      return {
        records: entries.slice(0, limit).map((entry) => rows.parse(entry.row)),
        more: entries.length > limit,
      };
    },
    async changes(after, limit) {
      const tx = db.transaction(["sync-dirty", "records"]);
      const entries = await request<Dirty[]>(
        tx
          .objectStore("sync-dirty")
          .getAll(IDBKeyRange.lowerBound(after, true), limit + 1),
      );
      const records = await Promise.all(
        entries.slice(0, limit).map(async (entry) => {
          const value = await request<Entry | undefined>(
            tx.objectStore("records").get(entry.id),
          );
          return {
            id: entry.id,
            sequence: entry.sequence,
            row: value ? rows.parse(value.row) : null,
          };
        }),
      );
      return { records, more: entries.length > limit };
    },
  };
  return {
    persistent: true,
    journal,
    close: () => db.close(),
    async transaction<T>(write: boolean, fn: (tx: Transaction) => Promise<T>) {
      const transaction = db.transaction(
        [...tables],
        write ? "readwrite" : "readonly",
      );
      const done = completed(transaction);
      void done.catch(() => undefined);
      const records = transaction.objectStore("records");
      const metadata = transaction.objectStore("metadata");
      const daily = transaction.objectStore("daily");
      const backup = transaction.objectStore("backup-work");
      const dirty = transaction.objectStore("sync-dirty");
      let tracking: Promise<boolean> | undefined;
      const tracked = () =>
        (tracking ??= request<boolean>(metadata.get(trackSyncKey)));
      async function noteChange(id: string) {
        const previous = await request(dirty.index("id").getKey(id));
        if (previous !== undefined) await request(dirty.delete(previous));
        await request(dirty.add({ id }));
      }
      const service: Transaction = {
        pageRows: async (after, limit, bytes) =>
          (
            await boundedPage<Entry>(
              records,
              after === undefined
                ? undefined
                : IDBKeyRange.lowerBound(after, true),
              limit,
              bytes,
              (entry) => entry.row,
            )
          ).map((entry) => entry.row),
        backup: {
          get: async <T>(key: string) =>
            (
              await request<{ key: string; value: T } | undefined>(
                backup.get(key),
              )
            )?.value,
          put: async (key, value) => {
            await request(backup.put({ key, value }));
          },
          clear: async (prefix) => {
            await request(backup.delete(backupRange(prefix)));
          },
          page: async <T>(prefix: string, after?: string) =>
            boundedPage<{ key: string; value: T }>(
              backup,
              backupRange(prefix, after),
              256,
              2 * 1024 * 1024,
              (entry) => entry.value,
            ),
        },
        get: async (id) => {
          const entry = await request<Entry | undefined>(records.get(id));
          return entry && rows.parse(entry.row);
        },
        query: async (search) => {
          const { index, low, high, matches, limit } = scan(search);
          const lower = search.ascending && search.after ? search.after : low;
          const upper = !search.ascending && search.after ? search.after : high;
          if (compare(lower, upper) > 0) return { records: [] };
          const range = IDBKeyRange.bound(
            lower,
            upper,
            Boolean(search.ascending && search.after),
            Boolean(!search.ascending && search.after),
          );
          const work = records
            .index(index)
            .openCursor(range, search.ascending ? "next" : "prev");
          return new Promise((resolve, reject) => {
            const found: { row: Row; value: OrderKey }[] = [];
            work.onerror = () => reject(work.error);
            work.onsuccess = () => {
              const cursor = work.result;
              if (!cursor || found.length > limit) {
                resolve(result(found, limit));
                return;
              }
              try {
                const row = rows.parse((cursor.value as Entry).row);
                if (matches(row))
                  found.push({ row, value: cursor.key as OrderKey });
                cursor.continue();
              } catch (error) {
                reject(error);
              }
            };
          });
        },
        countDue: async (through, scope, kind, after) => {
          const [lower, upper] = dueBounds(through, scope, kind, after);
          if (compare(lower, upper) > 0) return 0;
          return request(
            records.index("byDue").count(IDBKeyRange.bound(lower, upper)),
          );
        },
        countReviewEvents: async (from, to, outcome) => {
          const { index, low, high } = scan({
            kind: "review-event",
            from,
            to,
            scope: outcome ? "review-outcome=" + outcome : undefined,
          });
          return compare(low, high) > 0
            ? 0
            : request(records.index(index).count(IDBKeyRange.bound(low, high)));
        },
        put: async (row) => {
          await request(records.put(indexRow(row)));
          if (
            row.kind !== "profile" &&
            row.kind !== "tombstone" &&
            (await tracked())
          )
            await noteChange(row.id);
        },
        remove: async (id) => {
          const previous = (await tracked())
            ? await request<Entry | undefined>(records.get(id))
            : undefined;
          await request(records.delete(id));
          if (
            previous &&
            previous.row.kind !== "profile" &&
            previous.row.kind !== "tombstone"
          )
            await noteChange(id);
        },
        meta: async <T>(key: string) =>
          request<T | undefined>(metadata.get(key)),
        setMeta: async (key, value) => {
          await request(metadata.put(value, key));
        },
        daily: async (id) => request<Daily | undefined>(daily.get(id)),
        dailyRange: async (scope, from, to) =>
          request<Daily[]>(
            daily
              .index("byScope")
              .getAll(IDBKeyRange.bound([scope, from], [scope, to])),
          ),
        saveDaily: async (value) => {
          await request(daily.put(value));
        },
        clear: async () => {
          await Promise.all([
            request(records.clear()),
            request(metadata.clear()),
            request(daily.clear()),
            request(dirty.clear()),
          ]);
        },
      };
      let value: T;
      try {
        value = await fn(service);
      } catch (error) {
        try {
          transaction.abort();
        } catch {
          /* It already ended. */
        }
        await done.catch(() => undefined);
        throw error;
      }
      await done;
      return value;
    },
  };
}

export function memoryStore(): Store {
  let records = new Map<string, Entry>();
  let data = new Map<string, Daily>();
  let metadata = new Map<string, unknown>();
  let backupWork = new Map<string, unknown>();
  let queue: Promise<unknown> = Promise.resolve();
  return {
    persistent: false,
    close() {},
    transaction<T>(write: boolean, fn: (tx: Transaction) => Promise<T>) {
      const task = queue.then(async () => {
        const pending = write ? new Map(records) : records;
        const totals = write ? new Map(data) : data;
        const settings = write ? new Map(metadata) : metadata;
        const backups = write ? new Map(backupWork) : backupWork;
        const value = await fn({
          pageRows: async (after, limit) =>
            [...pending.keys()]
              .sort()
              .filter((id) => after === undefined || id > after)
              .slice(0, limit)
              .map((id) => structuredClone(pending.get(id)!.row)),
          backup: {
            get: async <V>(key: string) =>
              structuredClone(backups.get(key)) as V | undefined,
            put: async (key, value) => {
              backups.set(key, structuredClone(value));
            },
            clear: async (prefix) => {
              for (const key of backups.keys())
                if (key.startsWith(prefix)) backups.delete(key);
            },
            page: async <V>(prefix: string, after?: string) =>
              [...backups.keys()]
                .sort()
                .filter(
                  (key) =>
                    key.startsWith(prefix) &&
                    (after === undefined || key > after),
                )
                .slice(0, 256)
                .map((key) => ({
                  key,
                  value: structuredClone(backups.get(key)) as V,
                })),
          },
          get: async (id) => structuredClone(pending.get(id)?.row),
          query: async (search) => {
            const { index, low, high, matches, limit } = scan(search);
            const ordered = Array.from(pending.values())
              .flatMap((entry) =>
                (entry[index] ?? [])
                  .filter(
                    (value) =>
                      compare(value, low) >= 0 &&
                      compare(value, high) <= 0 &&
                      (!search.after ||
                        compare(value, search.after) *
                          (search.ascending ? 1 : -1) >
                          0) &&
                      matches(entry.row),
                  )
                  .map((value) => ({ value, row: entry.row })),
              )
              .sort(
                (a, b) =>
                  compare(a.value, b.value) * (search.ascending ? 1 : -1),
              );
            return structuredClone(result(ordered, limit));
          },
          countDue: async (through, scope, kind, after) => {
            const [lower, upper] = dueBounds(through, scope, kind, after);
            return [...pending.values()].filter(({ byDue }) =>
              byDue.some(
                (value) =>
                  compare(value, lower) >= 0 && compare(value, upper) <= 0,
              ),
            ).length;
          },
          countReviewEvents: async (from, to, outcome) =>
            [...pending.values()].filter(
              ({ row }) =>
                row.kind === "review-event" &&
                (!from || row.day >= from) &&
                (!to || row.day <= to) &&
                (!outcome || row.outcome.kind === outcome),
            ).length,
          put: async (row) => {
            pending.set(row.id, indexRow(structuredClone(row)));
          },
          remove: async (id) => {
            pending.delete(id);
          },
          meta: async <T>(key: string) =>
            structuredClone(settings.get(key)) as T | undefined,
          setMeta: async (key, value) => {
            settings.set(key, structuredClone(value));
          },
          daily: async (id) => structuredClone(totals.get(id)),
          dailyRange: async (scope, from, to) =>
            structuredClone(
              [...totals.values()]
                .filter(
                  (row) =>
                    row.scope === scope && row.day >= from && row.day <= to,
                )
                .sort((a, b) => a.day.localeCompare(b.day)),
            ),
          saveDaily: async (row) => {
            totals.set(row.id, structuredClone(row));
          },
          clear: async () => {
            pending.clear();
            totals.clear();
            settings.clear();
          },
        });
        if (write) {
          records = pending;
          data = totals;
          metadata = settings;
          backupWork = backups;
        }
        return value;
      });
      queue = task.catch(() => undefined);
      return task;
    },
  };
}
