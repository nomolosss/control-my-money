import { ApiError, ParseError } from "./errors.ts";
import { mcpMessage } from "./merchants.ts";
import { renderMonth } from "./page.ts";
import { jerusalemMonth } from "./present.ts";
import type { Sql } from "./sql.ts";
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
} from "./store.ts";

const BODY_LIMIT = 15 * 1024 * 1024;

export async function route(db: Sql, request: Request, now: Date = new Date()): Promise<Response> {
  try {
    return await dispatch(db, request, now);
  } catch (error) {
    if (error instanceof ApiError) return json(error.status, { error: error.message });
    if (error instanceof ParseError) return json(400, { error: error.message });
    console.error(error);
    return json(500, { error: "internal error" });
  }
}

async function dispatch(db: Sql, request: Request, now: Date): Promise<Response> {
  const url = new URL(request.url);
  const method = request.method;
  const body = await readLimited(request);
  const path = url.pathname;
  if (method === "GET" && path === "/api/health") return json(200, { ok: true });
  if (method === "POST" && path === "/mcp") return mcpHttp(db, body);
  if (method === "GET" && path === "/") return monthPage(db, url, now);

  if (method === "POST" && path === "/api/import") {
    if (mediaType(request) === "multipart/form-data") return importUpload(db, request, body, now);
    if (!body.length) throw new ApiError(400, "missing file");
    const result = await importFile(db, body, filenameFrom(url));
    return json(result.duplicate_file ? 409 : 201, result);
  }

  if (method === "GET" && path === "/api/transactions") {
    return json(200, await listTransactions(db, transactionQuery(url)));
  }
  const transactionId = matchId(path, "/api/transactions/");
  if (transactionId && method === "GET") return json(200, await getTransaction(db, transactionId));
  if (transactionId && method === "PATCH") {
    const payload = jsonObject(body);
    return json(
      200,
      await updateTransaction(db, transactionId, {
        ...("project_id" in payload ? { project_id: optionalId(payload.project_id, "project_id") } : {}),
        ...("category" in payload ? { category: optionalText(payload.category, "category") } : {}),
        ...("notes" in payload ? { notes: optionalText(payload.notes, "notes") } : {}),
      }),
    );
  }
  if (method === "POST" && path === "/api/transactions") {
    const payload = jsonObject(body);
    const created = await createTransaction(db, {
      date: requireDate(payload.date),
      amount: requireAmount(payload.amount, "amount"),
      description: typeof payload.description === "string" ? payload.description : "",
      notes: optionalText(payload.notes, "notes"),
      source: typeof payload.source === "string" ? payload.source : "bank",
      card_id: optionalId(payload.card_id, "card_id"),
      category: optionalText(payload.category, "category"),
      project_id: optionalId(payload.project_id, "project_id"),
    });
    return json(201, created);
  }

  if (method === "GET" && path === "/api/cards") return json(200, { cards: await listCards(db) });
  if (method === "POST" && path === "/api/cards") {
    const payload = jsonObject(body);
    if (typeof payload.last4 !== "string") throw new ApiError(400, "last4 must be 4 digits");
    return json(
      201,
      await createCard(db, {
        last4: payload.last4,
        name: optionalText(payload.name, "name"),
        label: optionalText(payload.label, "label"),
        issuer: optionalText(payload.issuer, "issuer"),
        color: optionalText(payload.color, "color"),
      }),
    );
  }
  const cardId = matchId(path, "/api/cards/");
  if (cardId && method === "POST" && mediaType(request) === "application/x-www-form-urlencoded") {
    return updateCardFromForm(db, cardId, request, body);
  }
  if (cardId && method === "PATCH") {
    const payload = jsonObject(body);
    if (!("label" in payload)) throw new ApiError(400, "nothing to update");
    return json(200, await updateCard(db, cardId, { label: optionalText(payload.label, "label") }));
  }

  if (method === "GET" && path === "/api/projects") {
    return json(200, { projects: await listProjects(db) });
  }
  if (method === "POST" && path === "/api/projects") {
    const payload = jsonObject(body);
    const name = requireText(payload.name, "name");
    return json(
      201,
      await createProject(db, {
        name,
        color: optionalText(payload.color, "color"),
        icon: optionalText(payload.icon, "icon"),
      }),
    );
  }
  const projectId = matchId(path, "/api/projects/");
  if (projectId && method === "PATCH") {
    const payload = jsonObject(body);
    return json(
      200,
      await updateProject(db, projectId, {
        ...(typeof payload.name === "string" ? { name: requireText(payload.name, "name") } : {}),
        ...("color" in payload ? { color: optionalText(payload.color, "color") } : {}),
        ...("icon" in payload ? { icon: optionalText(payload.icon, "icon") } : {}),
        ...("is_active" in payload ? { is_active: payload.is_active ? 1 : 0 } : {}),
      }),
    );
  }

  if (method === "GET" && path === "/api/goals") return json(200, { goals: await listGoals(db) });
  if (method === "POST" && path === "/api/goals") {
    const payload = jsonObject(body);
    return json(
      201,
      await createGoal(db, {
        name: requireText(payload.name, "name"),
        type: requireText(payload.type, "type"),
        project_id: optionalId(payload.project_id, "project_id"),
        target_amount: requireAmount(payload.target_amount, "target_amount"),
        period: optionalText(payload.period, "period"),
        start_date: payload.start_date == null ? null : requireDate(payload.start_date),
        end_date: payload.end_date == null ? null : requireDate(payload.end_date),
      }),
    );
  }

  if (method === "GET" && path === "/api/rules") return json(200, { rules: await listRules(db) });
  if (method === "POST" && path === "/api/rules") {
    const payload = jsonObject(body);
    return json(
      201,
      await createRule(db, {
        payee_name: requireText(payload.payee_name, "payee_name"),
        project_id: optionalId(payload.project_id, "project_id"),
        category: optionalText(payload.category, "category"),
        match_exact_amount: Boolean(payload.match_exact_amount),
      }),
    );
  }
  const ruleId = matchId(path, "/api/rules/");
  if (ruleId && method === "DELETE") {
    await deleteRule(db, ruleId);
    return json(200, { deleted: true });
  }

  if (method === "GET" && path === "/api/imports") {
    return json(200, { imports: await listImports(db) });
  }
  if (method === "GET" && path === "/api/summary") {
    const month = url.searchParams.get("month") ?? currentMonth();
    if (!/^\d{4}-\d{2}$/.test(month)) throw new ApiError(400, "month must be YYYY-MM");
    return json(200, await monthSummary(db, month));
  }

  return json(404, { error: "not found" });
}

async function mcpHttp(db: Sql, body: Buffer): Promise<Response> {
  const message = jsonObject(body) as {
    jsonrpc?: string;
    id?: number | string | null;
    method?: string;
    params?: Record<string, unknown>;
  };
  const response = await mcpMessage(db, message);
  if (response == null) return new Response(null, { status: 202 });
  return json(200, response);
}

async function monthPage(db: Sql, url: URL, now: Date): Promise<Response> {
  const month = pageMonth(url, now);
  const q = url.searchParams.get("q");
  const [summary, listed, allCards] = await Promise.all([
    monthSummary(db, month),
    listTransactions(db, {
      from: `${month}-01`,
      to: `${month}-31`,
      ...(q ? { q } : {}),
      limit: 500,
      offset: 0,
    }),
    listCards(db),
  ]);
  const transactions = (listed.transactions as Record<string, unknown>[]).map(pageTransaction);
  const used = new Set(transactions.flatMap((row) => (row.card_id != null && row.card_id > 0 ? [row.card_id] : [])));
  const cards = (allCards as Record<string, unknown>[]).map(pageCard).filter((card) => used.has(card.id));
  const html = renderMonth({
    month,
    summary: {
      spent: Number(summary.spent),
      income: Number(summary.income),
      net: Number(summary.net),
      both_sources: summary.both_sources,
    },
    transactions: transactions.map((row) => ({
      date: row.date,
      amount: row.amount,
      description: row.description,
      merchant_display_name: row.merchant_display_name,
      card_label: row.card_label,
      card_name: row.card_name,
      card_last4: row.card_last4,
      payee_name: row.payee_name,
      category: row.category,
      is_bit: row.is_bit,
    })),
    cards,
    notice: pageNotice(url),
    q: q ?? "",
  });
  return new Response(html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function pageMonth(url: URL, now: Date): string {
  const month = url.searchParams.get("month");
  if (month && /^\d{4}-\d{2}$/.test(month)) return month;
  return jerusalemMonth(now);
}

function pageNotice(url: URL): string | null {
  if (url.searchParams.get("duplicate") === "1") return "הקובץ הזה כבר נטען";
  if (!url.searchParams.has("inserted") || !url.searchParams.has("skipped")) return null;
  return `נוספו ${url.searchParams.get("inserted")}, דולגו ${url.searchParams.get("skipped")}`;
}

function pageTransaction(row: Record<string, unknown>) {
  return {
    card_id: row.card_id == null ? null : Number(row.card_id),
    date: String(row.date),
    amount: Number(row.amount),
    description: textOrNull(row.description),
    merchant_display_name: textOrNull(row.merchant_display_name),
    card_label: textOrNull(row.card_label),
    card_name: textOrNull(row.card_name),
    card_last4: textOrNull(row.card_last4),
    payee_name: textOrNull(row.payee_name),
    category: textOrNull(row.category),
    is_bit: Number(row.is_bit) || 0,
  };
}

function pageCard(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    last4: String(row.last4 ?? ""),
    name: textOrNull(row.name),
    label: textOrNull(row.label),
  };
}

function textOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

async function importUpload(db: Sql, request: Request, body: Buffer, now: Date): Promise<Response> {
  const form = await parseForm(request, body);
  const file = form.get("file");
  if (!(file instanceof File)) throw new ApiError(400, "missing file");
  const bytes = Buffer.from(await file.arrayBuffer());
  if (!bytes.length) throw new ApiError(400, "missing file");
  const result = await importFile(db, bytes, storedFilename(file.name));
  const month = jerusalemMonth(now);
  if (result.duplicate_file) return redirect(`/?month=${month}&duplicate=1`);
  return redirect(`/?month=${month}&inserted=${result.inserted}&skipped=${result.skipped_duplicates}`);
}

async function updateCardFromForm(db: Sql, id: number, request: Request, body: Buffer): Promise<Response> {
  const form = await parseForm(request, body);
  const label = form.get("label");
  const month = form.get("month");
  await updateCard(db, id, { label: optionalText(typeof label === "string" ? label : null, "label") });
  const monthValue = typeof month === "string" ? month : "";
  return redirect(`/?month=${encodeURIComponent(monthValue)}`);
}

async function readLimited(request: Request): Promise<Buffer> {
  const bytes = Buffer.from(await request.arrayBuffer());
  if (bytes.length > BODY_LIMIT) throw new ApiError(413, "file is too large");
  return bytes;
}

async function parseForm(request: Request, body: Buffer): Promise<FormData> {
  const headers = new Headers();
  const contentType = request.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);
  return new Request(request.url, { method: "POST", headers, body }).formData();
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function redirect(location: string): Response {
  return new Response(null, { status: 303, headers: { location } });
}

function mediaType(request: Request): string {
  return (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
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
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new ApiError(400, "date must be YYYY-MM-DD");
  }
  return value;
}

function filenameFrom(url: URL): string {
  return storedFilename(url.searchParams.get("filename") || "upload.xlsx");
}

function storedFilename(raw: string): string {
  const base = raw.split(/[/\\]/).pop() || "upload.xlsx";
  return base.slice(0, 200);
}

function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}
