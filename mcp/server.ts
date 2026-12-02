import readline from "node:readline";
import { defaultDatabasePath, openDatabase } from "../lib/db.ts";
import { mcpMessage } from "../lib/merchants.ts";
import { sqliteSql } from "../lib/sql.ts";

// The assistant does the research. This process only lists raw merchant names
// and stores the name, site, and description the assistant sends back.

const db = sqliteSql(openDatabase(process.env.DATABASE_PATH || defaultDatabasePath()));

const input = readline.createInterface({ input: process.stdin });
let pending = Promise.resolve();
input.on("line", (line) => {
  pending = pending.then(() => onLine(line)).catch((error: unknown) => {
    console.error(error);
  });
});

async function onLine(line: string) {
  const trimmed = line.trim();
  if (!trimmed) return;
  let message: {
    jsonrpc?: string;
    id?: number | string | null;
    method?: string;
    params?: Record<string, unknown>;
  };
  try {
    message = JSON.parse(trimmed) as typeof message;
  } catch {
    return;
  }
  if (!message || typeof message !== "object") return;
  const response = await mcpMessage(db, message);
  if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
}
