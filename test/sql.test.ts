import assert from "node:assert/strict";
import test from "node:test";
import { openDatabase } from "../lib/db.ts";
import { d1Sql, sqliteSql, type D1Like, type D1Prepared } from "../lib/sql.ts";

test("insert then get returns the row", async () => {
  const sql = sqliteSql(openDatabase(":memory:"));
  const inserted = await sql
    .prepare("INSERT INTO projects (name, color) VALUES (?, ?)")
    .bind("Home", "#333")
    .run();
  const row = await sql
    .prepare("SELECT id, name, color FROM projects WHERE id = ?")
    .bind(inserted.lastInsertRowid)
    .get();
  assert.equal(inserted.changes, 1);
  assert.deepEqual(row, { id: inserted.lastInsertRowid, name: "Home", color: "#333" });
});

test("a batch of two inserts is visible after it resolves", async () => {
  const sql = sqliteSql(openDatabase(":memory:"));
  await sql.batch([
    sql.prepare("INSERT INTO projects (name) VALUES (?)").bind("A"),
    sql.prepare("INSERT INTO projects (name) VALUES (?)").bind("B"),
  ]);
  const rows = await sql.prepare("SELECT name FROM projects ORDER BY name").all();
  assert.deepEqual(rows, [{ name: "A" }, { name: "B" }]);
});

test("two batches started together both commit", async () => {
  const sql = sqliteSql(openDatabase(":memory:"));
  const first = sql.batch([sql.prepare("INSERT INTO projects (name) VALUES (?)").bind("A")]);
  const second = sql.batch([sql.prepare("INSERT INTO projects (name) VALUES (?)").bind("B")]);
  await first;
  await second;
  const rows = await sql.prepare("SELECT name FROM projects ORDER BY name").all();
  assert.deepEqual(rows, [{ name: "A" }, { name: "B" }]);
});

test("a batch whose second statement is illegal leaves the first insert unstored", async () => {
  const sql = sqliteSql(openDatabase(":memory:"));
  await assert.rejects(
    sql.batch([
      sql.prepare("INSERT INTO projects (name) VALUES (?)").bind("A"),
      sql.prepare("INSERT INTO no_such_table (name) VALUES (?)").bind("B"),
    ]),
  );
  const count = await sql.prepare("SELECT COUNT(*) AS n FROM projects").get();
  assert.equal(count?.n, 0);
});

test("d1 batch calls db.batch once and run reads meta.changes", async () => {
  const execSql: string[] = [];
  const batches: D1Prepared[][] = [];
  const prepared: D1Prepared[] = [];
  const db: D1Like = {
    prepare() {
      const statement: D1Prepared = {
        bind() {
          return statement;
        },
        async first() {
          return { id: 4, name: "Home" };
        },
        async all() {
          return { results: [{ name: "Home" }] };
        },
        async run() {
          return { meta: { changes: 2, last_row_id: 4 } };
        },
      };
      prepared.push(statement);
      return statement;
    },
    async batch(statements) {
      batches.push(statements);
      return [];
    },
    async exec(sqlText) {
      execSql.push(sqlText);
    },
  };

  const sql = d1Sql(db);
  const insert = sql.prepare("INSERT INTO projects (name) VALUES (?)").bind("Home");
  await sql.batch([insert]);
  assert.equal(batches.length, 1);
  assert.deepEqual(batches[0], [prepared[0]]);
  assert.deepEqual(
    execSql.filter((query) => /\b(BEGIN|COMMIT|ROLLBACK)\b/i.test(query)),
    [],
  );

  const ran = await sql.prepare("UPDATE projects SET name = ?").bind("Home").run();
  assert.equal(ran.changes, 2);
  assert.equal(ran.lastInsertRowid, 4);

  const row = await sql.prepare("SELECT id, name FROM projects WHERE id = ?").bind(4).get();
  assert.deepEqual(row, { id: 4, name: "Home" });
  const rows = await sql.prepare("SELECT name FROM projects").all();
  assert.deepEqual(rows, [{ name: "Home" }]);
});
