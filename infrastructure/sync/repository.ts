import { canonical } from "../../packages/content-schema/src/serialization.ts";
import {
  rowId,
  rows,
  type Row,
} from "../../packages/progress-engine/src/model.ts";
import { digest, object } from "../account/http.ts";
import {
  batchSize,
  messageLimit,
  pageSize,
  recordLimit,
  syncVersion,
  type ChangePage,
  type Mutation,
  type Receipt,
} from "./contracts.ts";
import { first, type Database, type Statement, type Usage } from "./db.ts";

const encoder = new TextEncoder();
const immutable = new Set([
  "event",
  "evaluation",
  "review-event",
  "learning-path-revision",
]);
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
export const defaultAccountBytes = 32 * 1024 * 1024;
export type Owner = { account: string; session: string; now: number };

export class SyncError extends Error {
  readonly status: number;
  constructor(reason: string, status: number) {
    super(reason);
    this.status = status;
  }
}

export function natural(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function readMutations(input: unknown): Mutation[] {
  const data = object(input);
  if (data.version !== syncVersion) throw new SyncError("upgrade", 426);
  if (
    !Array.isArray(data.events) ||
    data.events.length === 0 ||
    data.events.length > batchSize
  )
    throw new SyncError("batch", 400);
  const ids = new Set<string>();
  const events = new Set<string>();
  return data.events.map((input: unknown) => {
    const { event, id: recordId, base, record } = object(input);
    if (
      typeof event !== "string" ||
      !uuid.test(event) ||
      events.has(event) ||
      typeof recordId !== "string" ||
      !rowId.safeParse(recordId).success ||
      ids.has(recordId) ||
      !natural(base)
    )
      throw new SyncError("mutation", 400);
    const value = record === null ? null : rows.parse(record);
    if (
      value &&
      (value.id !== recordId ||
        value.kind === "profile" ||
        value.kind === "tombstone")
    )
      throw new SyncError("record", 400);
    events.add(event);
    ids.add(recordId);
    return { event, id: recordId, base, record: value };
  });
}

const activeSession = `EXISTS (
  SELECT 1 FROM pe_sessions s JOIN pe_accounts a ON a.id=s.account
  WHERE s.key=? AND s.account=? AND s.expires>? AND s.idle_until>? AND a.deleted_at IS NULL
)`;

// The CTE makes the compare-and-set decision in the write transaction.
const stageSql = `WITH candidate AS (
  SELECT a.id AS account, r.version, CASE
    WHEN r.hash=? OR (r.id IS NULL AND ? IS NULL) THEN 'same'
    WHEN coalesce(r.version,0)<>? THEN 'conflict'
    WHEN r.id IS NOT NULL AND ? IS NOT NULL AND
      (r.kind<>? OR (? AND r.body IS NOT NULL)) THEN 'conflict'
    WHEN a.bytes-coalesce(r.bytes,0)+?>? THEN 'capacity'
    ELSE 'applied' END AS decision
  FROM pe_accounts a LEFT JOIN pe_records r ON r.account=a.id AND r.id=?
  WHERE a.id=? AND a.deleted_at IS NULL AND ${activeSession}
)
INSERT INTO pe_operations(account,event,fingerprint,record_id,version,status,created,batch)
SELECT account, ?, ?, ?, coalesce(version,0)+(decision='applied'), decision, ?, ?
FROM candidate WHERE 1
ON CONFLICT(account,event) DO NOTHING`;

const advance = `UPDATE pe_accounts
SET cursor=cursor+1, bytes=bytes-coalesce(
  (SELECT bytes FROM pe_records WHERE account=pe_accounts.id AND id=?),0
)+?
WHERE id=? AND EXISTS (
  SELECT 1 FROM pe_operations WHERE account=? AND event=? AND batch=? AND status='applied'
)`;
const save = `INSERT INTO pe_records(account,id,kind,version,cursor,hash,body,bytes)
SELECT o.account,o.record_id,coalesce(?,r.kind),o.version,a.cursor,?,?,?
FROM pe_operations o JOIN pe_accounts a ON a.id=o.account
LEFT JOIN pe_records r ON r.account=o.account AND r.id=o.record_id
WHERE o.account=? AND o.event=? AND o.batch=? AND o.status='applied'
ON CONFLICT(account,id) DO UPDATE SET version=excluded.version,cursor=excluded.cursor,
  hash=excluded.hash,body=excluded.body,bytes=excluded.bytes`;

type StoredReceipt = {
  event: string;
  version: number;
  status: Receipt["status"];
  fingerprint: string;
  batch: string;
};
type StoredRecord = {
  id: string;
  version: number;
  cursor: number;
  body: string | null;
  bytes: number;
};

const living = (owner: Owner) =>
  [owner.session, owner.account, owner.now, owner.now] as const;

export async function admit(db: Database, owner: Owner, limit = 120) {
  const window = Math.floor(owner.now / 60_000);
  return Boolean(
    await first(
      db
        .prepare(
          `UPDATE pe_accounts
    SET rate_count=CASE WHEN rate_window=? THEN rate_count+1 ELSE 1 END, rate_window=?
    WHERE id=? AND (rate_window<>? OR rate_count<?) AND ${activeSession}
    RETURNING id`,
        )
        .bind(window, window, owner.account, window, limit, ...living(owner)),
    ),
  );
}

export async function push(
  db: Database,
  owner: Owner,
  events: Mutation[],
  usage?: Usage,
  quota = defaultAccountBytes,
) {
  const batch = crypto.randomUUID();
  const incoming = await Promise.all(
    events.map(async (change) => {
      const body = change.record ? canonical(change.record) : null;
      const bytes = body ? encoder.encode(body).length : 0;
      if (bytes > recordLimit) throw new SyncError("record-size", 413);
      const hash = body ? await digest(body) : "deleted";
      const fingerprint = await digest(
        JSON.stringify([change.id, change.base, hash]),
      );
      return { ...change, body, hash, bytes, fingerprint };
    }),
  );
  const statements: Statement[] = [];
  for (const row of incoming) {
    const kind = row.record?.kind ?? null;
    statements.push(
      db
        .prepare(stageSql)
        .bind(
          row.hash,
          kind,
          row.base,
          kind,
          kind,
          Number(kind !== null && immutable.has(kind)),
          row.bytes,
          quota,
          row.id,
          owner.account,
          ...living(owner),
          row.event,
          row.fingerprint,
          row.id,
          owner.now,
          batch,
        ),
      db
        .prepare(advance)
        .bind(
          row.id,
          row.bytes,
          owner.account,
          owner.account,
          row.event,
          batch,
        ),
      db
        .prepare(save)
        .bind(
          kind,
          row.hash,
          row.body,
          row.bytes,
          owner.account,
          row.event,
          batch,
        ),
    );
  }
  statements.push(
    db
      .prepare(
        `SELECT event,version,status,fingerprint,batch FROM pe_operations
    WHERE account=? AND event IN (SELECT value FROM json_each(?)) AND ${activeSession}`,
      )
      .bind(
        owner.account,
        JSON.stringify(events.map((entry) => entry.event)),
        ...living(owner),
      ),
  );
  const result = await db.batch<StoredReceipt>(statements);
  const saved = new Map(result.at(-1)?.results.map((row) => [row.event, row]));
  if (saved.size !== events.length) throw new SyncError("session", 401);
  return incoming.map((entry): Receipt => {
    const row = saved.get(entry.event)!;
    const duplicate = row.batch !== batch;
    const status =
      row.fingerprint === entry.fingerprint ? row.status : "event-reused";
    if (usage) {
      usage.duplicates += Number(duplicate);
      usage.conflicts += Number(status === "conflict");
    }
    return { event: row.event, status, version: row.version, duplicate };
  });
}

export async function pull(
  db: Database,
  owner: Owner,
  after: number,
  pinned?: number,
  limit = pageSize,
): Promise<ChangePage> {
  const [state, records] = await db.batch<{ cursor: number } | StoredRecord>([
    db
      .prepare(`SELECT cursor FROM pe_accounts WHERE id=? AND ${activeSession}`)
      .bind(owner.account, ...living(owner)),
    db
      .prepare(
        `SELECT id,version,cursor,body,bytes FROM pe_records INDEXED BY pe_records_delta
      WHERE account=? AND cursor>? AND cursor<=? AND ${activeSession} ORDER BY cursor LIMIT ?`,
      )
      .bind(
        owner.account,
        after,
        pinned ?? Number.MAX_SAFE_INTEGER,
        ...living(owner),
        limit + 1,
      ),
  ]);
  const current = state?.results[0]?.cursor;
  if (current === undefined) throw new SyncError("session", 401);
  if (after > current || (pinned !== undefined && pinned !== current))
    throw new SyncError("snapshot-changed", 409);
  const found = (records?.results ?? []) as StoredRecord[];
  const page: ChangePage = {
    cursor: after,
    snapshot: current,
    more: false,
    records: [],
  };
  let bytes = 0;
  for (const row of found) {
    bytes += row.bytes + 240;
    if (bytes > messageLimit || page.records.length >= limit) {
      page.more = true;
      break;
    }
    page.records.push({
      id: row.id,
      version: row.version,
      cursor: row.cursor,
      record: row.body === null ? null : (JSON.parse(row.body) as Row),
    });
    page.cursor = row.cursor;
  }
  return page;
}
