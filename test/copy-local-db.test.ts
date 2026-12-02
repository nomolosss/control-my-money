import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { openDatabase } from "../lib/db.ts";
import { sqliteSql } from "../lib/sql.ts";
import { copyDatabase } from "../scripts/copy-local-db.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const description = 'קפה "עלית"';

function runCli(args: string[]) {
  return new Promise<{ stdout: string; stderr: string; code: number | null }>((resolve, reject) => {
    const child = spawn(process.execPath, ["scripts/copy-local-db.ts", ...args], { cwd: root });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`copy cli timed out\n${stdout}\n${stderr}`));
    }, 10000);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, code });
    });
  });
}

test("copyDatabase round-trips the quoted description and an empty source returns 0", async () => {
  const dir = mkdtempSync(join(tmpdir(), "copy-db-"));
  const from = sqliteSql(openDatabase(join(dir, "source.sqlite")));
  const card = await from
    .prepare("INSERT INTO cards (last4, name, label) VALUES (?, ?, ?)")
    .bind("4242", "Max", "כרטיס")
    .run();
  const project = await from.prepare("INSERT INTO projects (name) VALUES (?)").bind("Home").run();
  await from
    .prepare("INSERT INTO goals (name, type, project_id, target_amount) VALUES (?, ?, ?, ?)")
    .bind("Cap", "project", project.lastInsertRowid, 100)
    .run();
  await from
    .prepare("INSERT INTO relationship_rules (payee_name, project_id, category) VALUES (?, ?, ?)")
    .bind("payee-should-not-print", project.lastInsertRowid, "Food")
    .run();
  await from
    .prepare(
      `INSERT INTO transactions (source, card_id, date, amount, description, project_id, payee_name)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind("credit", card.lastInsertRowid, "2026-11-02", 98765.43, description, project.lastInsertRowid, "payee-should-not-print")
    .run();
  await from
    .prepare("INSERT INTO imports (filename, file_hash, source, transactions_count) VALUES (?, ?, ?, ?)")
    .bind("statement.xlsx", "hash-1", "credit", 1)
    .run();

  const to = sqliteSql(openDatabase(join(dir, "dest.sqlite")));
  const copied = await copyDatabase(from, to);
  const row = await to.prepare("SELECT description, amount, payee_name, card_id, project_id FROM transactions").get();
  const cardRow = await to.prepare("SELECT last4, label FROM cards").get();
  const goal = await to.prepare("SELECT project_id FROM goals").get();
  const imported = await to.prepare("SELECT file_hash FROM imports").get();

  assert.equal(copied.transactions, 1);
  assert.equal(row?.description, description);
  assert.equal(row?.amount, 98765.43);
  assert.equal(row?.payee_name, "payee-should-not-print");
  assert.equal(row?.card_id, card.lastInsertRowid);
  assert.equal(row?.project_id, project.lastInsertRowid);
  assert.deepEqual(cardRow, { last4: "4242", label: "כרטיס" });
  assert.equal(goal?.project_id, project.lastInsertRowid);
  assert.equal(imported?.file_hash, "hash-1");

  const emptyFrom = sqliteSql(openDatabase(":memory:"));
  const emptyTo = sqliteSql(openDatabase(":memory:"));
  const none = await copyDatabase(emptyFrom, emptyTo);
  assert.deepEqual(none, { transactions: 0 });
  const left = await emptyTo.prepare("SELECT COUNT(*) AS n FROM transactions").get();
  assert.equal(left?.n, 0);
});

test("the CLI prints only the transaction count", async () => {
  const dir = mkdtempSync(join(tmpdir(), "copy-cli-"));
  const source = join(dir, "source.sqlite");
  const dest = join(dir, "dest.sqlite");
  const sourceDb = openDatabase(source);
  const from = sqliteSql(sourceDb);
  await from
    .prepare("INSERT INTO transactions (source, date, amount, description, payee_name) VALUES (?, ?, ?, ?, ?)")
    .bind("credit", "2026-11-02", 98765.43, description, "payee-should-not-print")
    .run();
  sourceDb.close();

  const copied = await runCli([source, dest]);
  assert.equal(copied.code, 0);
  assert.equal(copied.stdout, "1\n");
  assert.equal(copied.stdout.includes("קפה"), false);
  assert.equal(copied.stderr.includes("קפה"), false);
  assert.equal(copied.stdout.includes("payee-should-not-print"), false);
  assert.equal(copied.stdout.includes("98765.43"), false);
  const row = await sqliteSql(openDatabase(dest)).prepare("SELECT description FROM transactions").get();
  assert.equal(row?.description, description);

  const missingDest = join(dir, "missing-dest.sqlite");
  const missing = await runCli([join(dir, "no-such.sqlite"), missingDest]);
  assert.equal(missing.code, 0);
  assert.equal(missing.stdout, "0\n");
  assert.equal(existsSync(missingDest), false);

  const emptySource = join(dir, "empty.sqlite");
  const emptyDest = join(dir, "empty-dest.sqlite");
  openDatabase(emptySource).close();
  const empty = await runCli([emptySource, emptyDest]);
  assert.equal(empty.code, 0);
  assert.equal(empty.stdout, "0\n");
  assert.equal(existsSync(emptyDest), false);
});
