import type { DatabaseSync } from "node:sqlite";

export type SqlRow = Record<string, unknown>;

export type SqlStatement = {
  bind(...values: unknown[]): SqlStatement;
  get(): Promise<SqlRow | undefined>;
  all(): Promise<SqlRow[]>;
  run(): Promise<{ changes: number; lastInsertRowid: number }>;
};

export type Sql = {
  prepare(sql: string): SqlStatement;
  exec(sql: string): Promise<void>;
  batch(statements: SqlStatement[]): Promise<void>;
};

export type D1Prepared = {
  bind(...values: unknown[]): D1Prepared;
  first(): Promise<unknown>;
  all(): Promise<{ results?: SqlRow[] }>;
  run(): Promise<{ meta?: { changes?: number; last_row_id?: number } }>;
};

export type D1Like = {
  prepare(sql: string): D1Prepared;
  batch(statements: D1Prepared[]): Promise<unknown[]>;
  exec(sql: string): Promise<unknown>;
};

function plain(row: object): SqlRow {
  return { ...row };
}

export function sqliteSql(db: DatabaseSync): Sql {
  const boundSql = new WeakMap<SqlStatement, { sql: string; readParams: () => unknown[] }>();

  function statement(sql: string): SqlStatement {
    let params: unknown[] = [];
    const bound: SqlStatement = {
      bind(...values: unknown[]) {
        params = values;
        return bound;
      },
      async get() {
        const row = db.prepare(sql).get(...(params as never[]));
        return row === undefined ? undefined : plain(row);
      },
      async all() {
        return db.prepare(sql).all(...(params as never[])).map((row) => plain(row));
      },
      async run() {
        const result = db.prepare(sql).run(...(params as never[]));
        return {
          changes: Number(result.changes),
          lastInsertRowid: Number(result.lastInsertRowid),
        };
      },
    };
    boundSql.set(bound, { sql, readParams: () => params });
    return bound;
  }

  return {
    prepare: statement,
    async exec(sql: string) {
      db.exec(sql);
    },
    async batch(statements: SqlStatement[]) {
      // node:sqlite has no atomic batch. The D1 binding must not send these.
      // No await: BEGIN through COMMIT or ROLLBACK must not yield on this connection.
      const bound = statements.map((statement) => {
        const row = boundSql.get(statement);
        if (!row) throw new Error("batch statement was not prepared by this connection");
        return row;
      });
      db.exec("BEGIN");
      try {
        for (const row of bound) db.prepare(row.sql).run(...(row.readParams() as never[]));
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

export function d1Sql(db: D1Like): Sql {
  const boundSql = new WeakMap<SqlStatement, () => D1Prepared>();

  function statement(sql: string): SqlStatement {
    let prepared = db.prepare(sql);
    const bound: SqlStatement = {
      bind(...values: unknown[]) {
        prepared = prepared.bind(...values);
        return bound;
      },
      async get() {
        const row = await prepared.first();
        if (!row || typeof row !== "object" || Array.isArray(row)) return undefined;
        return plain(row);
      },
      async all() {
        const result = await prepared.all();
        return (result.results ?? []).map((row) => plain(row));
      },
      async run() {
        const result = await prepared.run();
        return {
          changes: Number(result.meta?.changes ?? 0),
          lastInsertRowid: Number(result.meta?.last_row_id ?? 0),
        };
      },
    };
    boundSql.set(bound, () => prepared);
    return bound;
  }

  return {
    prepare: statement,
    async exec(sql: string) {
      await db.exec(sql);
    },
    async batch(statements: SqlStatement[]) {
      // D1 batch is atomic. Do not send BEGIN, COMMIT, or ROLLBACK.
      const prepared = statements.map((statement) => {
        const read = boundSql.get(statement);
        if (!read) throw new Error("batch statement was not prepared by this connection");
        return read();
      });
      await db.batch(prepared);
    },
  };
}
