import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type {
  Database,
  Parameter,
  QueryResult,
  Statement,
} from "../infrastructure/sync/db.ts";

export function migrations() {
  const directory = new URL(
    "../infrastructure/sync/migrations/",
    import.meta.url,
  );
  return readdirSync(directory)
    .filter((name) => /^\d+_.+\.sql$/u.test(name))
    .sort()
    .map((name) => ({
      name,
      sql: readFileSync(new URL(name, directory), "utf8"),
    }));
}

export function localD1(path = ":memory:") {
  const sqlite = new DatabaseSync(path, { enableForeignKeyConstraints: true });
  sqlite.exec(
    "CREATE TABLE IF NOT EXISTS local_migrations(name TEXT PRIMARY KEY)",
  );
  for (const migration of migrations()) {
    if (
      sqlite
        .prepare("SELECT name FROM local_migrations WHERE name=?")
        .get(migration.name)
    )
      continue;
    sqlite.exec("BEGIN");
    try {
      sqlite.exec(migration.sql);
      sqlite
        .prepare("INSERT INTO local_migrations(name) VALUES(?)")
        .run(migration.name);
      sqlite.exec("COMMIT");
    } catch (error) {
      sqlite.exec("ROLLBACK");
      sqlite.close();
      throw error;
    }
  }
  // SQLite returns exact changes and result rows here. D1's inspected and
  // indexed rows are measured separately with the local Cloudflare binding.
  const statements = new WeakMap<Statement, <T>() => QueryResult<T>>();
  const totalChanges = sqlite.prepare("SELECT total_changes() AS n");
  function statement(sql: string, values: Parameter[] = []): Statement {
    const run = <T>(): QueryResult<T> => {
      const start = performance.now();
      const before = Number(totalChanges.get()?.n);
      const results = sqlite.prepare(sql).all(...values) as T[];
      return {
        results,
        meta: {
          rows_written: Number(totalChanges.get()?.n) - before,
          rows_read: results.length,
          duration: performance.now() - start,
        },
      };
    };
    const wrapper: Statement = {
      bind: (...params) => statement(sql, params),
      all<T>() {
        return Promise.resolve(run<T>());
      },
    };
    statements.set(wrapper, run);
    return wrapper;
  }
  const db: Database = {
    prepare: (sql) => statement(sql),
    async batch<T>(pending: Statement[]) {
      sqlite.exec("BEGIN");
      try {
        const results = pending.map((item) => statements.get(item)!<T>());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
  return { db, sqlite, close: () => sqlite.close() };
}
