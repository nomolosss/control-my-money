import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const schemaPath = fileURLToPath(new URL("../schema.sql", import.meta.url));

export type DB = DatabaseSync;

export function openDatabase(path: string): DB {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(readFileSync(schemaPath, "utf8"));
  const cardColumns = db.prepare("SELECT name FROM pragma_table_info('cards')").all() as { name: string }[];
  if (!cardColumns.some((column) => column.name === "label")) {
    db.exec("ALTER TABLE cards ADD COLUMN label TEXT");
  }
  return db;
}

export function defaultDatabasePath(): string {
  return (
    process.env.DATABASE_PATH ||
    fileURLToPath(new URL("../data/expenses.db", import.meta.url))
  );
}
