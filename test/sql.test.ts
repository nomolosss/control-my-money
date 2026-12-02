import assert from "node:assert/strict";
import test from "node:test";
import { openDatabase } from "../lib/db.ts";
import { sqliteSql } from "../lib/sql.ts";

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
