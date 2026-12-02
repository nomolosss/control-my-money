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
