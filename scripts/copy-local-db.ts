import { existsSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { openDatabase, type DB } from "../lib/db.ts";
import { sqliteSql, type Sql, type SqlRow } from "../lib/sql.ts";

const tables: { name: string; columns: string[] }[] = [
  { name: "cards", columns: ["id", "last4", "name", "label", "issuer", "color", "created_at"] },
  { name: "projects", columns: ["id", "name", "color", "icon", "is_active", "created_at"] },
  {
    name: "goals",
    columns: ["id", "name", "type", "project_id", "target_amount", "period", "start_date", "end_date", "created_at"],
  },
  {
    name: "relationship_rules",
    columns: ["id", "payee_name", "project_id", "category", "match_exact_amount", "created_at"],
  },
  {
    name: "transactions",
    columns: [
      "id",
      "source",
      "card_id",
      "date",
      "amount",
      "currency",
      "description",
      "notes",
      "category",
      "project_id",
      "is_bit",
      "payee_name",
      "merchant_display_name",
      "merchant_website",
      "merchant_description",
      "enrichment_confidence",
      "enriched_at",
      "hash",
      "created_at",
    ],
  },
  { name: "imports", columns: ["id", "filename", "file_hash", "source", "transactions_count", "created_at"] },
];

export async function copyDatabase(from: Sql, to: Sql): Promise<{ transactions: number }> {
  const statements = [];
  let transactions = 0;
  for (const table of tables) {
    const rows = await from.prepare(`SELECT ${table.columns.join(", ")} FROM ${table.name}`).all();
    if (table.name === "transactions") transactions = rows.length;
    const sql = `INSERT INTO ${table.name} (${table.columns.join(", ")}) VALUES (${table.columns.map(() => "?").join(", ")})`;
    for (const row of rows) {
      // bind overwrites one params array, so each copied row needs its own prepare.
      statements.push(to.prepare(sql).bind(...values(row, table.columns)));
    }
  }
  // No transaction rows: copy nothing else. The CLI also skips opening the destination.
  if (transactions === 0) return { transactions: 0 };
  await to.batch(statements);
  return { transactions };
}

function values(row: SqlRow, columns: string[]): unknown[] {
  return columns.map((column) => row[column]);
}

async function transactionCount(db: DB): Promise<number> {
  const row = await sqliteSql(db).prepare("SELECT COUNT(*) AS n FROM transactions").get();
  return Number(row?.n ?? 0);
}

async function main(): Promise<void> {
  const source = process.argv[2];
  const dest = process.argv[3];
  if (!source || !dest || !existsSync(source)) {
    console.log("0");
    return;
  }
  const fromDb = openDatabase(source);
  try {
    if ((await transactionCount(fromDb)) === 0) {
      console.log("0");
      return;
    }
    const toDb = openDatabase(dest);
    try {
      const copied = await copyDatabase(sqliteSql(fromDb), sqliteSql(toDb));
      console.log(String(copied.transactions));
    } finally {
      toDb.close();
    }
  } finally {
    fromDb.close();
  }
}

function invokedAsCli(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (invokedAsCli()) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "copy failed");
    process.exitCode = 1;
  });
}
