import { createHash, randomUUID } from "node:crypto";
import type { CanonicalTransaction } from "./canonical.ts";
import { ApiError, ParseError } from "./errors.ts";
import { bitInfo, money } from "./import-max.ts";
import { parseUpload } from "./parse-upload.ts";
import type { Sql, SqlStatement } from "./sql.ts";

// shortcut: a card is identified by last4 only, upgrade when two issuers share those digits
// shortcut: match_exact_amount is saved and not applied, the rule has no target amount

type Rule = { project_id: number | null; category: string | null };

type StoredCard = { id: number; name: string | null };

type PlannedCard = { last4: string; name: string | null; issuer: string | null };

type PlannedTransaction = {
  hash: string;
  source: string;
  cardId: number | null;
  newCardLast4: string | null;
  date: string;
  amount: number;
  currency: string;
  description: string;
  notes: string | null;
  category: string | null;
  projectId: number | null;
  isBit: number;
  payeeName: string | null;
};

export type ImportResult = {
  duplicate_file: boolean;
  import_id: number | null;
  filename: string;
  parsed: number;
  inserted: number;
  skipped_duplicates: number;
  rules_applied: number;
  ids: number[];
};

const INSERT_TRANSACTION = `INSERT INTO transactions (
             source, card_id, date, amount, currency, description, notes,
             category, project_id, is_bit, payee_name, hash
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

const INSERT_TRANSACTION_NEW_CARD = `INSERT INTO transactions (
             source, card_id, date, amount, currency, description, notes,
             category, project_id, is_bit, payee_name, hash
           ) VALUES (?, (SELECT id FROM cards WHERE last4 = ?), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

export async function importFile(db: Sql, bytes: Buffer, filename: string): Promise<ImportResult> {
  const fileHash = sha256(bytes);
  const existing = (await db.prepare("SELECT id FROM imports WHERE file_hash = ?").bind(fileHash).get()) as
    | { id: number }
    | undefined;
  if (existing) {
    return {
      duplicate_file: true,
      import_id: Number(existing.id),
      filename,
      parsed: 0,
      inserted: 0,
      skipped_duplicates: 0,
      rules_applied: 0,
      ids: [],
    };
  }

  let parsed;
  try {
    parsed = parseUpload(bytes);
  } catch (error) {
    if (error instanceof ParseError) throw error;
    throw new ParseError("could not read this file");
  }

  const [hashRows, cardRows, ruleRows] = await Promise.all([
    db.prepare("SELECT hash FROM transactions WHERE hash IS NOT NULL").all(),
    db.prepare("SELECT id, last4, name FROM cards").all(),
    db
      .prepare("SELECT payee_name, project_id, category FROM relationship_rules ORDER BY id DESC")
      .all(),
  ]);
  const knownHashes = new Set(hashRows.map((row) => String(row.hash)));
  const cards = new Map<string, StoredCard>();
  for (const row of cardRows as { id: number; last4: string; name: string | null }[]) {
    if (!cards.has(row.last4)) cards.set(row.last4, { id: Number(row.id), name: row.name });
  }
  const rules = new Map<string, Rule>();
  for (const row of ruleRows as { payee_name: string; project_id: number | null; category: string | null }[]) {
    if (!rules.has(row.payee_name)) {
      rules.set(row.payee_name, { project_id: row.project_id, category: row.category });
    }
  }

  const seen = new Map<string, number>();
  const newCards = new Map<string, PlannedCard>();
  const cardUpdates = new Map<number, { name: string; issuer: string | null }>();
  const planned: PlannedTransaction[] = [];
  let skipped = 0;
  let rulesApplied = 0;

  for (const raw of parsed.transactions) {
    const detected = bitInfo(raw.description, raw.notes);
    const row = {
      ...raw,
      isBit: raw.isBit || detected.isBit,
      payeeName: raw.payeeName ?? detected.payeeName,
    };
    const identity = row.externalId
      ? `${parsed.provider}|id|${row.externalId}`
      : [
          parsed.provider,
          row.date,
          row.amount.toFixed(2),
          row.description,
          row.valueDate ?? "",
          row.cardLast4 ?? "",
        ].join("|");
    const occurrence = row.externalId ? 0 : (seen.get(identity) ?? 0);
    if (!row.externalId) seen.set(identity, occurrence + 1);
    const hash = sha256(row.externalId ? identity : `${identity}|${occurrence}`);
    if (knownHashes.has(hash)) {
      skipped += 1;
      continue;
    }
    knownHashes.add(hash);
    const applied = row.payeeName
      ? appliedRule(rules.get(row.payeeName), row)
      : { category: row.category, projectId: null, matched: false };
    if (applied.matched) rulesApplied += 1;
    const card = planCard(cards, newCards, cardUpdates, row.cardLast4, row.cardName);
    planned.push({
      hash,
      source: parsed.source,
      cardId: card.cardId,
      newCardLast4: card.newCardLast4,
      date: row.date,
      amount: row.amount,
      currency: row.currency,
      description: row.description,
      notes: row.notes,
      category: applied.category,
      projectId: applied.projectId,
      isBit: row.isBit ? 1 : 0,
      payeeName: row.payeeName,
    });
  }

  // Cards are inserted before transactions so a new last4 is visible in the same batch.
  const statements: SqlStatement[] = [];
  for (const card of newCards.values()) {
    statements.push(
      db
        .prepare("INSERT INTO cards (last4, name, issuer) VALUES (?, ?, ?)")
        .bind(card.last4, card.name, card.issuer),
    );
  }
  for (const [id, update] of cardUpdates) {
    statements.push(
      db
        .prepare("UPDATE cards SET name = ?, issuer = COALESCE(issuer, ?) WHERE id = ?")
        .bind(update.name, update.issuer, id),
    );
  }
  for (const row of planned) {
    statements.push(transactionInsert(db, row));
  }
  statements.push(
    db
      .prepare("INSERT INTO imports (filename, file_hash, source, transactions_count) VALUES (?, ?, ?, ?)")
      .bind(filename, fileHash, parsed.source, planned.length),
  );
  await db.batch(statements);

  const ids = await insertedIds(db, planned.map((row) => row.hash));
  const recorded = (await db.prepare("SELECT id FROM imports WHERE file_hash = ?").bind(fileHash).get()) as
    | { id: number }
    | undefined;
  if (!recorded) throw new Error("import was not recorded");
  return {
    duplicate_file: false,
    import_id: Number(recorded.id),
    filename,
    parsed: parsed.transactions.length,
    inserted: ids.length,
    skipped_duplicates: skipped,
    rules_applied: rulesApplied,
    ids,
  };
}

export type TransactionInput = {
  date: string;
  amount: number;
  description?: string;
  notes?: string | null;
  source?: string;
  card_id?: number | null;
  category?: string | null;
  project_id?: number | null;
};

export async function createTransaction(db: Sql, input: TransactionInput) {
  const source = input.source ?? "bank";
  if (source !== "bank" && source !== "credit") {
    throw new ApiError(400, "source must be bank or credit");
  }
  const description = (input.description ?? "").trim();
  const notes = input.notes?.trim() || null;
  const bit = bitInfo(description, notes);
  const applied = await applyRule(db, {
    category: input.category ?? null,
    payeeName: bit.payeeName,
    isBit: bit.isBit,
  });
  const projectId = input.project_id ?? applied.projectId;
  try {
    const inserted = await db
      .prepare(
        `INSERT INTO transactions (
           source, card_id, date, amount, currency, description, notes,
           category, project_id, is_bit, payee_name, hash
         ) VALUES (?, ?, ?, ?, 'ILS', ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        source,
        input.card_id ?? null,
        input.date,
        money(input.amount),
        description,
        notes,
        input.category ?? applied.category,
        projectId,
        bit.isBit ? 1 : 0,
        bit.payeeName,
        sha256(`manual|${randomUUID()}`),
      )
      .run();
    return await getTransaction(db, Number(inserted.lastInsertRowid));
  } catch (error) {
    rethrowConstraint(error);
  }
}

export type TransactionPatch = {
  project_id?: number | null;
  category?: string | null;
  notes?: string | null;
};

export async function updateTransaction(db: Sql, id: number, patch: TransactionPatch) {
  const sets: string[] = [];
  const params: Array<string | number | null> = [];
  if ("project_id" in patch) {
    sets.push("project_id = ?");
    params.push(patch.project_id ?? null);
  }
  if ("category" in patch) {
    sets.push("category = ?");
    params.push(patch.category ?? null);
  }
  if ("notes" in patch) {
    sets.push("notes = ?");
    params.push(patch.notes ?? null);
  }
  if (!sets.length) throw new ApiError(400, "nothing to update");
  params.push(id);
  try {
    const result = await db.prepare(`UPDATE transactions SET ${sets.join(", ")} WHERE id = ?`).bind(...params).run();
    if (result.changes === 0) throw new ApiError(404, "transaction not found");
  } catch (error) {
    rethrowConstraint(error);
  }
  return getTransaction(db, id);
}

export type TransactionQuery = {
  from?: string;
  to?: string;
  cardId?: number;
  projectId?: number;
  source?: string;
  category?: string;
  q?: string;
  limit: number;
  offset: number;
};

export async function listTransactions(db: Sql, query: TransactionQuery) {
  const where: string[] = [];
  const params: Array<string | number> = [];
  if (query.from) {
    where.push("t.date >= ?");
    params.push(query.from);
  }
  if (query.to) {
    where.push("t.date <= ?");
    params.push(query.to);
  }
  if (query.cardId) {
    where.push("t.card_id = ?");
    params.push(query.cardId);
  }
  if (query.projectId) {
    where.push("t.project_id = ?");
    params.push(query.projectId);
  }
  if (query.source) {
    where.push("t.source = ?");
    params.push(query.source);
  }
  if (query.category) {
    where.push("t.category = ?");
    params.push(query.category);
  }
  if (query.q) {
    const like = likePattern(query.q);
    // Trimming a non-empty query to nothing still returns the month's rows.
    if (like) {
      where.push(
        `(t.description LIKE ? ESCAPE '\\' OR IFNULL(t.notes, '') LIKE ? ESCAPE '\\' OR IFNULL(t.payee_name, '') LIKE ? ESCAPE '\\' OR IFNULL(t.category, '') LIKE ? ESCAPE '\\')`,
      );
      params.push(like, like, like, like);
    }
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const total = (await db
    .prepare(`SELECT COUNT(*) AS n FROM transactions t ${clause}`)
    .bind(...params)
    .get()) as { n: number };
  const transactions = await db
    .prepare(
      `SELECT t.*, c.last4 AS card_last4, c.name AS card_name, c.label AS card_label, p.name AS project_name
       FROM transactions t
       LEFT JOIN cards c ON c.id = t.card_id
       LEFT JOIN projects p ON p.id = t.project_id
       ${clause}
       ORDER BY t.date DESC, t.id DESC
       LIMIT ? OFFSET ?`,
    )
    .bind(...params, query.limit, query.offset)
    .all();
  return { transactions, total: Number(total.n) };
}

export async function getTransaction(db: Sql, id: number) {
  const row = await db
    .prepare(
      `SELECT t.*, c.last4 AS card_last4, c.name AS card_name, c.label AS card_label, p.name AS project_name
       FROM transactions t
       LEFT JOIN cards c ON c.id = t.card_id
       LEFT JOIN projects p ON p.id = t.project_id
       WHERE t.id = ?`,
    )
    .bind(id)
    .get();
  if (!row) throw new ApiError(404, "transaction not found");
  return row;
}

export async function listCards(db: Sql) {
  return db.prepare("SELECT * FROM cards ORDER BY id").all();
}

export async function createCard(
  db: Sql,
  input: {
    last4: string;
    name?: string | null;
    label?: string | null;
    issuer?: string | null;
    color?: string | null;
  },
) {
  if (!/^\d{4}$/.test(input.last4)) throw new ApiError(400, "last4 must be 4 digits");
  const existing = await db.prepare("SELECT * FROM cards WHERE last4 = ?").bind(input.last4).get();
  if (existing) throw new ApiError(409, "card already exists");
  const inserted = await db
    .prepare("INSERT INTO cards (last4, name, label, issuer, color) VALUES (?, ?, ?, ?, ?)")
    .bind(input.last4, input.name ?? null, input.label ?? null, input.issuer ?? null, input.color ?? null)
    .run();
  return db.prepare("SELECT * FROM cards WHERE id = ?").bind(Number(inserted.lastInsertRowid)).get();
}

export async function updateCard(db: Sql, id: number, patch: { label?: string | null }) {
  if (!("label" in patch)) throw new ApiError(400, "nothing to update");
  const result = await db.prepare("UPDATE cards SET label = ? WHERE id = ?").bind(patch.label ?? null, id).run();
  if (result.changes === 0) throw new ApiError(404, "card not found");
  return db.prepare("SELECT * FROM cards WHERE id = ?").bind(id).get();
}

export async function listProjects(db: Sql) {
  return db
    .prepare(
      `SELECT p.*, COALESCE(SUM(t.amount), 0) AS spent, COUNT(t.id) AS transaction_count
       FROM projects p
       LEFT JOIN transactions t ON t.project_id = p.id
       GROUP BY p.id
       ORDER BY p.id`,
    )
    .all();
}

export async function createProject(
  db: Sql,
  input: { name: string; color?: string | null; icon?: string | null },
) {
  const inserted = await db
    .prepare("INSERT INTO projects (name, color, icon) VALUES (?, ?, ?)")
    .bind(input.name, input.color ?? null, input.icon ?? null)
    .run();
  return db.prepare("SELECT * FROM projects WHERE id = ?").bind(Number(inserted.lastInsertRowid)).get();
}

export async function updateProject(
  db: Sql,
  id: number,
  patch: { name?: string; color?: string | null; icon?: string | null; is_active?: number },
) {
  const sets: string[] = [];
  const params: Array<string | number | null> = [];
  if (patch.name !== undefined) {
    sets.push("name = ?");
    params.push(patch.name);
  }
  if ("color" in patch) {
    sets.push("color = ?");
    params.push(patch.color ?? null);
  }
  if ("icon" in patch) {
    sets.push("icon = ?");
    params.push(patch.icon ?? null);
  }
  if (patch.is_active !== undefined) {
    sets.push("is_active = ?");
    params.push(patch.is_active);
  }
  if (!sets.length) throw new ApiError(400, "nothing to update");
  params.push(id);
  const result = await db.prepare(`UPDATE projects SET ${sets.join(", ")} WHERE id = ?`).bind(...params).run();
  if (result.changes === 0) throw new ApiError(404, "project not found");
  return db.prepare("SELECT * FROM projects WHERE id = ?").bind(id).get();
}

export type GoalInput = {
  name: string;
  type: string;
  project_id?: number | null;
  target_amount: number;
  period?: string | null;
  start_date?: string | null;
  end_date?: string | null;
};

export async function createGoal(db: Sql, input: GoalInput) {
  if (input.type !== "project" && input.type !== "monthly") {
    throw new ApiError(400, "type must be project or monthly");
  }
  if (input.type === "project" && !input.project_id) {
    throw new ApiError(400, "a project goal needs project_id");
  }
  try {
    const inserted = await db
      .prepare(
        `INSERT INTO goals (name, type, project_id, target_amount, period, start_date, end_date)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        input.name,
        input.type,
        input.project_id ?? null,
        money(input.target_amount),
        input.period ?? null,
        input.start_date ?? null,
        input.end_date ?? null,
      )
      .run();
    return await goalWithProgress(db, Number(inserted.lastInsertRowid));
  } catch (error) {
    rethrowConstraint(error);
  }
}

export async function listGoals(db: Sql) {
  const rows = (await db.prepare("SELECT id FROM goals ORDER BY id").all()) as { id: number }[];
  const goals = [];
  for (const row of rows) goals.push(await goalWithProgress(db, Number(row.id)));
  return goals;
}

export async function listRules(db: Sql) {
  return db.prepare("SELECT * FROM relationship_rules ORDER BY id").all();
}

export async function createRule(
  db: Sql,
  input: {
    payee_name: string;
    project_id?: number | null;
    category?: string | null;
    match_exact_amount?: boolean;
  },
) {
  try {
    const inserted = await db
      .prepare(
        `INSERT INTO relationship_rules (payee_name, project_id, category, match_exact_amount)
         VALUES (?, ?, ?, ?)`,
      )
      .bind(
        input.payee_name.trim(),
        input.project_id ?? null,
        input.category ?? null,
        input.match_exact_amount ? 1 : 0,
      )
      .run();
    return await db.prepare("SELECT * FROM relationship_rules WHERE id = ?").bind(Number(inserted.lastInsertRowid)).get();
  } catch (error) {
    rethrowConstraint(error);
  }
}

export async function deleteRule(db: Sql, id: number) {
  const result = await db.prepare("DELETE FROM relationship_rules WHERE id = ?").bind(id).run();
  if (result.changes === 0) throw new ApiError(404, "rule not found");
}

export async function listImports(db: Sql) {
  return db.prepare("SELECT * FROM imports ORDER BY id DESC").all();
}

export async function monthSummary(db: Sql, month: string) {
  const from = `${month}-01`;
  const to = `${month}-31`;
  const totals = (await db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END), 0) AS spent,
         COALESCE(SUM(CASE WHEN amount < 0 THEN -amount ELSE 0 END), 0) AS income,
         COALESCE(SUM(amount), 0) AS net,
         COUNT(*) AS count,
         COALESCE(SUM(CASE WHEN source = 'credit' THEN 1 ELSE 0 END), 0) AS credit_rows,
         COALESCE(SUM(CASE WHEN source = 'bank' THEN 1 ELSE 0 END), 0) AS bank_rows
       FROM transactions
       WHERE date >= ? AND date <= ?`,
    )
    .bind(from, to)
    .get()) as {
    spent: number;
    income: number;
    net: number;
    count: number;
    credit_rows: number;
    bank_rows: number;
  };
  const byCategory = await db
    .prepare(
      `SELECT COALESCE(category, 'Uncategorized') AS category,
              ROUND(SUM(amount), 2) AS total,
              COUNT(*) AS count
       FROM transactions
       WHERE date >= ? AND date <= ? AND amount > 0
       GROUP BY category
       ORDER BY total DESC`,
    )
    .bind(from, to)
    .all();
  const byProject = await db
    .prepare(
      `SELECT p.id, p.name, ROUND(SUM(t.amount), 2) AS total, COUNT(t.id) AS count
       FROM transactions t
       JOIN projects p ON p.id = t.project_id
       WHERE t.date >= ? AND t.date <= ?
       GROUP BY p.id
       ORDER BY total DESC`,
    )
    .bind(from, to)
    .all();
  return {
    month,
    spent: money(totals.spent),
    income: money(totals.income),
    net: money(totals.net),
    count: Number(totals.count),
    both_sources: Number(totals.credit_rows) > 0 && Number(totals.bank_rows) > 0,
    by_category: byCategory,
    by_project: byProject,
  };
}

async function goalWithProgress(db: Sql, id: number) {
  const goal = (await db.prepare("SELECT * FROM goals WHERE id = ?").bind(id).get()) as {
    id: number;
    type: string;
    project_id: number | null;
    target_amount: number;
    start_date: string | null;
    end_date: string | null;
  };
  let spent = 0;
  if (goal.type === "project" && goal.project_id) {
    const row = (await db
      .prepare(
        `SELECT COALESCE(SUM(amount), 0) AS spent
         FROM transactions
         WHERE project_id = ?
           AND (? IS NULL OR date >= ?)
           AND (? IS NULL OR date <= ?)`,
      )
      .bind(goal.project_id, goal.start_date, goal.start_date, goal.end_date, goal.end_date)
      .get()) as { spent: number };
    spent = row.spent;
  } else if (goal.type === "monthly") {
    const month = currentMonth();
    const row = (await db
      .prepare(
        `SELECT COALESCE(SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END), 0) AS spent
         FROM transactions
         WHERE date >= ? AND date <= ?`,
      )
      .bind(`${month}-01`, `${month}-31`)
      .get()) as { spent: number };
    spent = row.spent;
  }
  const target = Number(goal.target_amount);
  return {
    ...goal,
    spent: money(spent),
    remaining: money(target - spent),
    progress_percent: target > 0 ? Math.round((spent / target) * 100) : 0,
  };
}

function appliedRule(
  rule: Rule | undefined,
  row: { category: string | null },
): { category: string | null; projectId: number | null; matched: boolean } {
  if (!rule) return { category: row.category, projectId: null, matched: false };
  return {
    category: rule.category || row.category,
    projectId: rule.project_id,
    matched: true,
  };
}

async function applyRule(
  db: Sql,
  row: Pick<CanonicalTransaction, "category" | "payeeName" | "isBit">,
): Promise<{ category: string | null; projectId: number | null; matched: boolean }> {
  if (!row.payeeName) return { category: row.category, projectId: null, matched: false };
  const rule = (await db
    .prepare(
      "SELECT project_id, category FROM relationship_rules WHERE payee_name = ? ORDER BY id DESC LIMIT 1",
    )
    .bind(row.payeeName)
    .get()) as Rule | undefined;
  return appliedRule(rule, row);
}

function planCard(
  cards: Map<string, StoredCard>,
  newCards: Map<string, PlannedCard>,
  cardUpdates: Map<number, { name: string; issuer: string | null }>,
  last4: string | null,
  cardName: string | null,
): { cardId: number | null; newCardLast4: string | null } {
  if (!last4 || !/^\d{4}$/.test(last4)) return { cardId: null, newCardLast4: null };
  const existing = cards.get(last4);
  if (existing) {
    if (!existing.name && cardName) {
      existing.name = cardName;
      cardUpdates.set(existing.id, { name: cardName, issuer: issuerFromName(cardName) });
    }
    return { cardId: existing.id, newCardLast4: null };
  }
  const pending = newCards.get(last4);
  if (pending) {
    if (!pending.name && cardName) {
      pending.name = cardName;
      pending.issuer = issuerFromName(cardName);
    }
    return { cardId: null, newCardLast4: last4 };
  }
  newCards.set(last4, { last4, name: cardName, issuer: issuerFromName(cardName) });
  return { cardId: null, newCardLast4: last4 };
}

function transactionInsert(db: Sql, row: PlannedTransaction): SqlStatement {
  if (row.newCardLast4) {
    return db.prepare(INSERT_TRANSACTION_NEW_CARD).bind(
      row.source,
      row.newCardLast4,
      row.date,
      row.amount,
      row.currency,
      row.description,
      row.notes,
      row.category,
      row.projectId,
      row.isBit,
      row.payeeName,
      row.hash,
    );
  }
  return db.prepare(INSERT_TRANSACTION).bind(
    row.source,
    row.cardId,
    row.date,
    row.amount,
    row.currency,
    row.description,
    row.notes,
    row.category,
    row.projectId,
    row.isBit,
    row.payeeName,
    row.hash,
  );
}

// D1 allows 100 bound parameters. The import batch has already committed, so stay under that cap.
const ID_LOOKUP_CHUNK = 50;

async function insertedIds(db: Sql, hashes: string[]): Promise<number[]> {
  if (!hashes.length) return [];
  const idByHash = new Map<string, number>();
  for (let start = 0; start < hashes.length; start += ID_LOOKUP_CHUNK) {
    const chunk = hashes.slice(start, start + ID_LOOKUP_CHUNK);
    const placeholders = chunk.map(() => "?").join(", ");
    const rows = (await db
      .prepare(`SELECT id, hash FROM transactions WHERE hash IN (${placeholders})`)
      .bind(...chunk)
      .all()) as { id: number; hash: string }[];
    for (const row of rows) idByHash.set(String(row.hash), Number(row.id));
  }
  return hashes.map((hash) => {
    const id = idByHash.get(hash);
    if (id == null) throw new Error("inserted transaction is missing");
    return id;
  });
}

// D1 allows 50 bytes in a LIKE pattern. Both % and each escape byte count.
const LIKE_PATTERN_BYTES = 50;
const utf8 = new TextEncoder();

function likePattern(raw: string): string | null {
  let query = raw;
  while (query.length > 0) {
    const pattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
    if (utf8.encode(pattern).length <= LIKE_PATTERN_BYTES) return pattern;
    query = Array.from(query).slice(0, -1).join("");
  }
  return null;
}

function issuerFromName(name: string | null): string | null {
  if (!name) return null;
  if (/max/i.test(name)) return "Max";
  if (/\bcal\b/i.test(name) || name.includes("כאל")) return "Cal";
  if (/isracard/i.test(name) || name.includes("ישראכרט")) return "Isracard";
  if (/amex/i.test(name) || name.includes("אמריקן")) return "Amex";
  return null;
}

function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

function rethrowConstraint(error: unknown): never {
  if (error instanceof ApiError) throw error;
  if (error instanceof Error && /FOREIGN KEY/i.test(error.message)) {
    throw new ApiError(400, "related record was not found");
  }
  throw error;
}
