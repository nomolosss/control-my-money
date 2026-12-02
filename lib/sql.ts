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
    return bound;
  }

  return {
    prepare: statement,
    async exec(sql: string) {
      db.exec(sql);
    },
    async batch(statements: SqlStatement[]) {
      // node:sqlite has no atomic batch. The D1 binding must not send these.
      db.exec("BEGIN");
      try {
        for (const statement of statements) await statement.run();
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
