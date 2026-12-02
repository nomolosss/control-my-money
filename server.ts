import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultDatabasePath, openDatabase, type DB } from "./lib/db.ts";
import { sqliteSql } from "./lib/sql.ts";
import { ApiError, ParseError } from "./lib/errors.ts";
import {
  createCard,
  createGoal,
  createProject,
  createRule,
  createTransaction,
  deleteRule,
  getTransaction,
  importFile,
  updateCard,
  listCards,
  listGoals,
  listImports,
  listProjects,
  listRules,
  listTransactions,
  monthSummary,
  updateProject,
  updateTransaction,
} from "./lib/store.ts";

// shortcut: no auth and no CORS, the process listens on 127.0.0.1 only

const BODY_LIMIT = 15 * 1024 * 1024;

type Result = { status: number; json: unknown };

export async function handleRequest(db: DB, method: string, url: URL, body: Buffer): Promise<Result> {
  try {
    return await dispatch(db, method, url, body);
  } catch (error) {
    if (error instanceof ApiError) return { status: error.status, json: { error: error.message } };
    if (error instanceof ParseError) return { status: 400, json: { error: error.message } };
    console.error(error);
    return { status: 500, json: { error: "internal error" } };
  }
}

async function dispatch(database: DB, method: string, url: URL, body: Buffer): Promise<Result> {
  const db = sqliteSql(database);
  const path = url.pathname;
  if (method === "GET" && path === "/api/health") return { status: 200, json: { ok: true } };

  if (method === "POST" && path === "/api/import") {
    if (!body.length) throw new ApiError(400, "missing file");
    const result = await importFile(db, body, filenameFrom(url));
    return { status: result.duplicate_file ? 409 : 201, json: result };
  }

  if (method === "GET" && path === "/api/transactions") {
    return { status: 200, json: await listTransactions(db, transactionQuery(url)) };
  }
  const transactionId = matchId(path, "/api/transactions/");
  if (transactionId && method === "GET") return { status: 200, json: await getTransaction(db, transactionId) };
  if (transactionId && method === "PATCH") {
    const json = jsonObject(body);
    return {
      status: 200,
      json: await updateTransaction(db, transactionId, {
        ...("project_id" in json ? { project_id: optionalId(json.project_id, "project_id") } : {}),
        ...("category" in json ? { category: optionalText(json.category, "category") } : {}),
        ...("notes" in json ? { notes: optionalText(json.notes, "notes") } : {}),
      }),
    };
  }
  if (method === "POST" && path === "/api/transactions") {
    const json = jsonObject(body);
    const created = await createTransaction(db, {
      date: requireDate(json.date),
      amount: requireAmount(json.amount, "amount"),
      description: typeof json.description === "string" ? json.description : "",
      notes: optionalText(json.notes, "notes"),
      source: typeof json.source === "string" ? json.source : "bank",
      card_id: optionalId(json.card_id, "card_id"),
      category: optionalText(json.category, "category"),
      project_id: optionalId(json.project_id, "project_id"),
    });
    return { status: 201, json: created };
  }

  if (method === "GET" && path === "/api/cards") return { status: 200, json: { cards: await listCards(db) } };
  if (method === "POST" && path === "/api/cards") {
    const json = jsonObject(body);
    if (typeof json.last4 !== "string") throw new ApiError(400, "last4 must be 4 digits");
    return {
      status: 201,
      json: await createCard(db, {
        last4: json.last4,
        name: optionalText(json.name, "name"),
        label: optionalText(json.label, "label"),
        issuer: optionalText(json.issuer, "issuer"),
        color: optionalText(json.color, "color"),
      }),
    };
  }
  const cardId = matchId(path, "/api/cards/");
  if (cardId && method === "PATCH") {
    const json = jsonObject(body);
    if (!("label" in json)) throw new ApiError(400, "nothing to update");
    return {
      status: 200,
      json: await updateCard(db, cardId, { label: optionalText(json.label, "label") }),
    };
  }

  if (method === "GET" && path === "/api/projects") {
    return { status: 200, json: { projects: await listProjects(db) } };
  }
  if (method === "POST" && path === "/api/projects") {
    const json = jsonObject(body);
    const name = requireText(json.name, "name");
    return {
      status: 201,
      json: await createProject(db, {
        name,
        color: optionalText(json.color, "color"),
        icon: optionalText(json.icon, "icon"),
      }),
    };
  }
  const projectId = matchId(path, "/api/projects/");
  if (projectId && method === "PATCH") {
    const json = jsonObject(body);
    return {
      status: 200,
      json: await updateProject(db, projectId, {
        ...(typeof json.name === "string" ? { name: requireText(json.name, "name") } : {}),
        ...("color" in json ? { color: optionalText(json.color, "color") } : {}),
        ...("icon" in json ? { icon: optionalText(json.icon, "icon") } : {}),
        ...("is_active" in json ? { is_active: json.is_active ? 1 : 0 } : {}),
      }),
    };
  }

  if (method === "GET" && path === "/api/goals") return { status: 200, json: { goals: await listGoals(db) } };
  if (method === "POST" && path === "/api/goals") {
    const json = jsonObject(body);
    return {
      status: 201,
      json: await createGoal(db, {
        name: requireText(json.name, "name"),
        type: requireText(json.type, "type"),
        project_id: optionalId(json.project_id, "project_id"),
        target_amount: requireAmount(json.target_amount, "target_amount"),
        period: optionalText(json.period, "period"),
        start_date: json.start_date == null ? null : requireDate(json.start_date),
        end_date: json.end_date == null ? null : requireDate(json.end_date),
      }),
    };
  }

  if (method === "GET" && path === "/api/rules") return { status: 200, json: { rules: await listRules(db) } };
  if (method === "POST" && path === "/api/rules") {
    const json = jsonObject(body);
    return {
      status: 201,
      json: await createRule(db, {
        payee_name: requireText(json.payee_name, "payee_name"),
        project_id: optionalId(json.project_id, "project_id"),
        category: optionalText(json.category, "category"),
        match_exact_amount: Boolean(json.match_exact_amount),
      }),
    };
  }
  const ruleId = matchId(path, "/api/rules/");
  if (ruleId && method === "DELETE") {
    await deleteRule(db, ruleId);
    return { status: 200, json: { deleted: true } };
  }

  if (method === "GET" && path === "/api/imports") {
    return { status: 200, json: { imports: await listImports(db) } };
  }
  if (method === "GET" && path === "/api/summary") {
    const month = url.searchParams.get("month") ?? currentMonth();
    if (!/^\d{4}-\d{2}$/.test(month)) throw new ApiError(400, "month must be YYYY-MM");
    return { status: 200, json: await monthSummary(db, month) };
  }

  return { status: 404, json: { error: "not found" } };
}

export function startServer(db: DB, port = Number(process.env.PORT) || 3000) {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      const body = await readBody(req);
      const result = await handleRequest(db, req.method || "GET", url, body);
      send(res, result.status, result.json);
    } catch (error) {
      if (error instanceof ApiError) send(res, error.status, { error: error.message });
      else {
        console.error(error);
        send(res, 500, { error: "internal error" });
      }
    }
  });

  return new Promise<{ port: number; close: () => Promise<void> }>((resolveListen) => {
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      const actual = typeof address === "object" && address ? address.port : port;
      resolveListen({
        port: actual,
        close: () =>
          new Promise((done, reject) => {
            server.close((error) => (error ? reject(error) : done()));
          }),
      });
    });
  });
}

function send(res: ServerResponse, status: number, json: unknown) {
  const payload = JSON.stringify(json);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > BODY_LIMIT) {
        reject(new ApiError(413, "file is too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolveBody(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function jsonObject(body: Buffer): Record<string, unknown> {
  if (!body.length) throw new ApiError(400, "missing JSON body");
  let value: unknown;
  try {
    value = JSON.parse(body.toString("utf8"));
  } catch {
    throw new ApiError(400, "invalid JSON");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ApiError(400, "JSON body must be an object");
  }
  return value as Record<string, unknown>;
}

function transactionQuery(url: URL) {
  const source = url.searchParams.get("source") ?? undefined;
  if (source && source !== "bank" && source !== "credit") {
    throw new ApiError(400, "source must be bank or credit");
  }
  const limit = numberParam(url, "limit", 100);
  const offset = numberParam(url, "offset", 0);
  return {
    from: dateParam(url, "from"),
    to: dateParam(url, "to"),
    cardId: idParam(url, "card_id"),
    projectId: idParam(url, "project_id"),
    source,
    category: url.searchParams.get("category") ?? undefined,
    q: url.searchParams.get("q") ?? undefined,
    limit: Math.min(Math.max(limit, 1), 500),
    offset: Math.max(offset, 0),
  };
}

function dateParam(url: URL, name: string): string | undefined {
  const value = url.searchParams.get(name);
  if (!value) return undefined;
  return requireDate(value);
}

function idParam(url: URL, name: string): number | undefined {
  const value = url.searchParams.get(name);
  if (!value) return undefined;
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new ApiError(400, `${name} must be an id`);
  return id;
}

function numberParam(url: URL, name: string, fallback: number): number {
  const value = url.searchParams.get(name);
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new ApiError(400, `${name} must be a number`);
  return parsed;
}

function matchId(path: string, prefix: string): number | null {
  if (!path.startsWith(prefix)) return null;
  const rest = path.slice(prefix.length);
  if (!/^\d+$/.test(rest)) return null;
  return Number(rest);
}

function requireText(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) throw new ApiError(400, `${field} is required`);
  return value.trim();
}

function optionalText(value: unknown, field: string): string | null {
  if (value == null) return null;
  if (typeof value !== "string") throw new ApiError(400, `${field} must be a string`);
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
}

function optionalId(value: unknown, field: string): number | null {
  if (value == null) return null;
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new ApiError(400, `${field} must be an id`);
  }
  return value;
}

function requireAmount(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ApiError(400, `${field} must be a number`);
  }
  return value;
}

function requireDate(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new ApiError(400, "date must be YYYY-MM-DD");
  }
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new ApiError(400, "date must be YYYY-MM-DD");
  }
  return value;
}

function filenameFrom(url: URL): string {
  const raw = url.searchParams.get("filename") || "upload.xlsx";
  const base = raw.split(/[/\\]/).pop() || "upload.xlsx";
  return base.slice(0, 200);
}

function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  const db = openDatabase(defaultDatabasePath());
  const { port } = await startServer(db);
  console.log(`listening on http://127.0.0.1:${port}`);
}
