import readline from "node:readline";
import { defaultDatabasePath, openDatabase, type DB } from "../lib/db.ts";

// The assistant does the research. This process only lists raw merchant names
// and stores the name, site, and description the assistant sends back.

type Rpc = {
  jsonrpc?: string;
  id?: number | string | null;
  method?: string;
  params?: Record<string, unknown>;
};

const db = openDatabase(process.env.DATABASE_PATH || defaultDatabasePath());

const tools = [
  {
    name: "list_merchants",
    description:
      "List merchant names as they appear on statements. By default only names that have no friendly name yet. You look up the business yourself, then call set_merchant_enrichment. Bit transfers with the same description are separate rows per payee.",
    inputSchema: {
      type: "object",
      properties: {
        only_missing: {
          type: "boolean",
          description: "When true (default), skip merchants that already have a display name.",
        },
        limit: { type: "integer", description: "Maximum merchants to return. Default 50, maximum 100." },
      },
    },
  },
  {
    name: "set_merchant_enrichment",
    description:
      "Save a friendly name for every charge with this exact statement description. This is the only write. It does not change the amount, category, project, or the original description. Pass payee_name to update one Bit person and leave the other Bit charges alone. Omit the website when you are not sure of it.",
    inputSchema: {
      type: "object",
      properties: {
        description: { type: "string", description: "Exact statement text from list_merchants." },
        payee_name: { type: "string", description: "Bit payee. Omit for a normal merchant." },
        merchant_display_name: { type: "string", description: "Name a person would recognize." },
        merchant_website: { type: "string", description: "Website, or omit if unknown." },
        merchant_description: { type: "string", description: "One short sentence about the business." },
        enrichment_confidence: {
          type: "number",
          description: "How sure you are, from 0 to 1. Omit if you do not want to score it.",
        },
      },
      required: ["description", "merchant_display_name"],
    },
  },
];

function handle(message: Rpc): Record<string, unknown> | null {
  if (message.id == null) return null;
  try {
    if (message.method === "initialize") {
      return ok(message.id, {
        protocolVersion: "2024-11-05",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "expenses", version: "0.1.0" },
      });
    }
    if (message.method === "ping") return ok(message.id, {});
    if (message.method === "tools/list") return ok(message.id, { tools });
    if (message.method === "tools/call") return ok(message.id, callTool(message.params ?? {}));
    return fail(message.id, -32601, `unknown method ${message.method ?? ""}`);
  } catch (error) {
    const text = error instanceof Error ? error.message : "tool failed";
    return ok(message.id, { content: [{ type: "text", text }], isError: true });
  }
}

function callTool(params: Record<string, unknown>) {
  const name = params.name;
  const args = (params.arguments ?? {}) as Record<string, unknown>;
  if (name === "list_merchants") return textResult(listMerchants(db, args));
  if (name === "set_merchant_enrichment") return textResult(setEnrichment(db, args));
  throw new Error(`unknown tool ${String(name)}`);
}

function listMerchants(database: DB, args: Record<string, unknown>) {
  const onlyMissing = args.only_missing !== false;
  const limit = Math.min(Math.max(Number(args.limit) || 50, 1), 100);
  const rows = database
    .prepare(
      `SELECT description,
              IFNULL(payee_name, '') AS payee_name,
              COUNT(*) AS count,
              ROUND(SUM(amount), 2) AS total,
              MIN(date) AS first_date,
              MAX(date) AS last_date,
              MAX(category) AS category,
              MAX(notes) AS notes,
              MAX(source) AS source,
              MAX(merchant_display_name) AS merchant_display_name,
              MAX(merchant_website) AS merchant_website,
              MAX(merchant_description) AS merchant_description
       FROM transactions
       WHERE TRIM(IFNULL(description, '')) != ''
       GROUP BY description, IFNULL(payee_name, '')
       HAVING (? = 0 OR MAX(merchant_display_name) IS NULL OR TRIM(merchant_display_name) = '')
       ORDER BY count DESC, description
       LIMIT ?`,
    )
    .all(onlyMissing ? 1 : 0, limit) as Record<string, unknown>[];
  return {
    merchants: rows.map((row) => ({
      ...row,
      payee_name: row.payee_name || null,
    })),
  };
}

function setEnrichment(database: DB, args: Record<string, unknown>) {
  const description = requireText(args.description, "description");
  const displayName = requireText(args.merchant_display_name, "merchant_display_name");
  const payee = typeof args.payee_name === "string" ? args.payee_name.trim() : "";
  const website = optionalText(args.merchant_website, "merchant_website");
  const about = optionalText(args.merchant_description, "merchant_description");
  let confidence: number | null = null;
  if (args.enrichment_confidence != null) {
    if (typeof args.enrichment_confidence !== "number" || args.enrichment_confidence < 0 || args.enrichment_confidence > 1) {
      throw new Error("enrichment_confidence must be a number from 0 to 1");
    }
    confidence = args.enrichment_confidence;
  }
  const result = database
    .prepare(
      `UPDATE transactions
       SET merchant_display_name = ?,
           merchant_website = ?,
           merchant_description = ?,
           enrichment_confidence = ?,
           enriched_at = ?
       WHERE description = ? AND IFNULL(payee_name, '') = ?`,
    )
    .run(displayName, website, about, confidence, new Date().toISOString(), description, payee);
  if (result.changes === 0) {
    throw new Error(
      payee
        ? `no charges with description ${JSON.stringify(description)} for payee ${JSON.stringify(payee)}`
        : `no charges with description ${JSON.stringify(description)}`,
    );
  }
  return {
    updated: result.changes,
    description,
    payee_name: payee || null,
    merchant_display_name: displayName,
    merchant_website: website,
    merchant_description: about,
    enrichment_confidence: confidence,
  };
}

function requireText(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${field} is required`);
  return value.trim();
}

function optionalText(value: unknown, field: string): string | null {
  if (value == null) return null;
  if (typeof value !== "string") throw new Error(`${field} must be a string`);
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
}

function textResult(value: unknown) {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}

function ok(id: number | string, result: unknown) {
  return { jsonrpc: "2.0", id, result };
}

function fail(id: number | string, code: number, message: string) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

const input = readline.createInterface({ input: process.stdin });
input.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let message: Rpc;
  try {
    message = JSON.parse(trimmed) as Rpc;
  } catch {
    return;
  }
  const response = handle(message);
  if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
});
