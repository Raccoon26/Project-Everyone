import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import {
  canonical,
  fingerprint,
  sha256,
} from "../../packages/content-schema/src/canonical.ts";
import {
  identity,
  type ContentKey,
  type ContentRecord,
  type Registry,
} from "../../packages/content-schema/src/model.ts";
import type {
  Grant,
  ListQuery,
} from "../../packages/content-schema/src/editorial.ts";

type Audit = { sequence: number; previous: string; hash: string; body: string };
const firstHash = "0".repeat(64);
type RecordRow = { body: string };
type EditorialControls = Omit<Registry, "records">;

export function editorialDatabase(file: string, register: Registry) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA busy_timeout=5000;
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS controls (slot INTEGER PRIMARY KEY CHECK(slot=1), body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS records (
      id TEXT NOT NULL, revision INTEGER NOT NULL, kind TEXT NOT NULL,
      locale TEXT NOT NULL, territory TEXT NOT NULL, level INTEGER, state TEXT NOT NULL,
      title TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(id, revision));
    CREATE INDEX IF NOT EXISTS records_queue ON records(state, kind, locale, id, revision);
    CREATE TABLE IF NOT EXISTS audit (
      sequence INTEGER PRIMARY KEY, previous TEXT NOT NULL, hash TEXT NOT NULL, body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS receipts (actor TEXT NOT NULL, id TEXT NOT NULL, digest TEXT NOT NULL, result TEXT NOT NULL, PRIMARY KEY(actor,id));
  `);
  const put = db.prepare(`INSERT INTO records VALUES(?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id,revision) DO UPDATE SET kind=excluded.kind, locale=excluded.locale, territory=excluded.territory,
      level=excluded.level, state=excluded.state, title=excluded.title, body=excluded.body`);
  const putControls = db.prepare(
    "INSERT INTO controls VALUES(1,?) ON CONFLICT(slot) DO UPDATE SET body=excluded.body",
  );
  function transaction<T>(perform: () => T) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = perform();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  function write(record: ContentRecord) {
    const territory =
      record.scope.kind === "international"
        ? ""
        : record.scope.kind === "country"
          ? record.scope.country
          : record.scope.subdivision;
    const level =
      record.data.level ??
      (record.data.practice as { level?: unknown } | undefined)?.level;
    put.run(
      record.id,
      record.revision,
      record.kind,
      record.locale,
      territory,
      typeof level === "number" ? level : null,
      record.state,
      record.title,
      canonical(record),
    );
  }
  try {
    transaction(() => {
      if (db.prepare("SELECT 1 FROM controls").get()) return;
      const { records, ...metadata } = register;
      putControls.run(canonical(metadata));
      for (const record of records) write(record);
    });
  } catch (error) {
    db.close();
    throw error;
  }
  const controls = () =>
    JSON.parse(
      (db.prepare("SELECT body FROM controls WHERE slot=1").get() as RecordRow)
        .body,
    ) as EditorialControls;
  function targetControls<
    K extends "sources" | "rights" | "reviews" | "approvals",
  >(field: K, key: ContentKey): EditorialControls[K] {
    const rows = db
      .prepare(
        `SELECT value FROM controls,json_each(controls.body,'$.${field}')
      WHERE slot=1 AND json_extract(value,'$.target.id')=? AND json_extract(value,'$.target.revision')=?
      ORDER BY CAST(json_each.key AS INTEGER)`,
      )
      .all(key.id, key.revision);
    return rows.map((row) =>
      JSON.parse(String(row.value)),
    ) as EditorialControls[K];
  }
  const withdrawn = (key: ContentKey) =>
    Boolean(
      db
        .prepare(
          `SELECT 1 FROM controls,json_each(controls.body,'$.tombstones') WHERE slot=1
    AND json_extract(value,'$.id')=? AND (json_extract(value,'$.revision') IS NULL OR json_extract(value,'$.revision')=?) LIMIT 1`,
        )
        .get(key.id, key.revision),
    );
  const read = (key: ContentKey) => {
    const row = db
      .prepare("SELECT body FROM records WHERE id=? AND revision=?")
      .get(key.id, key.revision) as RecordRow | undefined;
    return row ? (JSON.parse(row.body) as ContentRecord) : undefined;
  };
  const registry = (): Registry => ({
    ...controls(),
    records: (
      db
        .prepare("SELECT body FROM records ORDER BY id,revision")
        .all() as RecordRow[]
    ).map((row) => JSON.parse(row.body) as ContentRecord),
  });
  const select = ({
    kind,
    state,
    locale,
    territory,
    level,
    discipline,
    curriculum,
    q,
    limit,
    after,
  }: ListQuery) => {
    const values: SQLInputValue[] = [];
    const filters: string[] = [];
    for (const [column, value] of Object.entries({
      kind,
      state,
      locale,
      level,
    }))
      if (value !== undefined) {
        filters.push(`${column}=?`);
        values.push(value);
      }
    if (territory !== undefined) {
      filters.push("(territory=? OR substr(territory,1,length(?)+1)=?||'-')");
      values.push(territory, territory, territory);
    }
    if (q) {
      filters.push("(instr(lower(title),lower(?))>0 OR instr(id,?)>0)");
      values.push(q, q);
    }
    if (discipline) {
      filters.push(
        "EXISTS(SELECT 1 FROM json_each(body,'$.disciplines') WHERE value=?)",
      );
      values.push(discipline);
    }
    if (curriculum) {
      filters.push(
        "EXISTS(SELECT 1 FROM json_each(body,'$.links') WHERE json_extract(value,'$.role')='curriculum' AND json_extract(value,'$.target.id')||'@'||json_extract(value,'$.target.revision')=?)",
      );
      values.push(curriculum);
    }
    if (after) {
      filters.push("(id,revision)>(?,?)");
      values.push(after.id, after.revision);
    }
    const rows = db
      .prepare(
        `SELECT body FROM records ${filters.length ? `WHERE ${filters.join(" AND ")}` : ""} ORDER BY id, revision LIMIT ?`,
      )
      .all(...values, limit + 1) as RecordRow[];
    const items = rows
      .slice(0, limit)
      .map((row) => JSON.parse(row.body) as ContentRecord);
    const last = items.at(-1);
    return {
      items,
      next:
        rows.length > limit && last
          ? { id: last.id, revision: last.revision }
          : null,
      rowsRead: rows.length,
    };
  };
  function audit(
    actor: Grant,
    event: {
      action: string;
      at: string;
      result: string;
      reason?: string;
      target?: string;
      release?: string;
      count?: number;
      error?: string;
    },
  ) {
    const previous = db
      .prepare("SELECT sequence,hash FROM audit ORDER BY sequence DESC LIMIT 1")
      .get() as Pick<Audit, "sequence" | "hash"> | undefined;
    const sequence = (previous?.sequence ?? 0) + 1;
    const predecessor = previous?.hash ?? firstHash;
    const body = canonical({ role: actor.role, actor: actor.actor, ...event });
    const hash = sha256(canonical([sequence, predecessor, body]));
    db.prepare("INSERT INTO audit VALUES(?,?,?,?)").run(
      sequence,
      predecessor,
      hash,
      body,
    );
  }
  function verifyAudit() {
    let before = firstHash,
      sequence = 0;
    for (const row of db
      .prepare("SELECT * FROM audit ORDER BY sequence")
      .iterate() as Iterable<Audit>) {
      if (
        row.sequence !== ++sequence ||
        row.previous !== before ||
        row.hash !== sha256(canonical([sequence, before, row.body]))
      )
        return { valid: false, sequence };
      before = row.hash;
    }
    return { valid: true, sequence, head: before };
  }
  function auditPage(before: number) {
    return (
      db
        .prepare(
          "SELECT * FROM audit WHERE sequence<? ORDER BY sequence DESC LIMIT 50",
        )
        .all(before) as Audit[]
    ).map((row) => ({ ...row, body: JSON.parse(row.body) as unknown }));
  }
  const receipt = (actor: string, id: string) =>
    db
      .prepare("SELECT digest,result FROM receipts WHERE actor=? AND id=?")
      .get(actor, id) as { digest: string; result: string } | undefined;
  const saveReceipt = (
    actor: string,
    id: string,
    digest: string,
    result: unknown,
  ) =>
    db
      .prepare("INSERT INTO receipts VALUES(?,?,?,?)")
      .run(actor, id, digest, canonical(result));
  const history = (id: string, before: number) =>
    (
      db
        .prepare(
          "SELECT body FROM records WHERE id=? AND revision<? ORDER BY revision DESC LIMIT 50",
        )
        .all(id, before) as RecordRow[]
    ).map(({ body }) => {
      const row = JSON.parse(body) as ContentRecord;
      return {
        key: identity(row),
        revision: row.revision,
        fingerprint: fingerprint(row),
        state: row.state,
        title: row.title,
      };
    });
  return {
    close: () => db.close(),
    db,
    transaction,
    read,
    write,
    registry,
    controls,
    targetControls,
    withdrawn,
    updateControls: (data: Registry) =>
      putControls.run(canonical({ ...data, records: undefined })),
    select,
    audit,
    verifyAudit,
    auditPage,
    receipt,
    saveReceipt,
    history,
  };
}
