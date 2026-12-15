// Structural subset of the D1 Worker binding. It also allows the SQL adapter in tests.
export type Parameter = string | number | null;
export type QueryResult<T> = {
  results: T[];
  meta: { rows_read?: number; rows_written?: number; duration?: number };
};
export interface Statement {
  bind(...values: Parameter[]): Statement;
  all<T>(): Promise<QueryResult<T>>;
}
export interface Database {
  prepare(sql: string): Statement;
  batch<T>(statements: Statement[]): Promise<QueryResult<T>[]>;
}

export type Usage = {
  requests: number;
  rowsRead: number;
  rowsWritten: number;
  databaseMs: number;
  incomingBytes: number;
  outgoingBytes: number;
  duplicates: number;
  retries: number;
  conflicts: number;
};

export function metered(db: Database, usage?: Usage): Database {
  if (!usage) return db;
  function count<T>(result: QueryResult<T>) {
    usage!.rowsRead += result.meta.rows_read ?? 0;
    usage!.rowsWritten += result.meta.rows_written ?? 0;
    usage!.databaseMs += result.meta.duration ?? 0;
    return result;
  }
  const original = new WeakMap<Statement, Statement>();
  function wrap(stmt: Statement): Statement {
    const shell: Statement = {
      bind: (...values) => wrap(stmt.bind(...values)),
      async all<T>() {
        return count(await stmt.all<T>());
      },
    };
    original.set(shell, stmt);
    return shell;
  }
  return {
    prepare: (sql) => wrap(db.prepare(sql)),
    async batch<T>(statements: Statement[]) {
      return (
        await db.batch<T>(statements.map((stmt) => original.get(stmt) ?? stmt))
      ).map(count);
    },
  };
}

export async function first<T>(statement: Statement) {
  return (await statement.all<T>()).results[0];
}
