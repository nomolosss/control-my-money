import { createHash, randomUUID } from "node:crypto";
import type { DB } from "./db.ts";
import type { CanonicalTransaction } from "./canonical.ts";
import { ApiError, ParseError } from "./errors.ts";
import { bitInfo, money } from "./import-max.ts";
import { parseUpload } from "./parse-upload.ts";

// shortcut: a card is identified by last4 only, upgrade when two issuers share those digits
// shortcut: match_exact_amount is saved and not applied, the rule has no target amount

type Rule = { project_id: number | null; category: string | null };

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

export function importFile(db: DB, bytes: Buffer, filename: string): ImportResult {
  const fileHash = sha256(bytes);
  const existing = db.prepare("SELECT id FROM imports WHERE file_hash = ?").get(fileHash) as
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

  let statement;
  try {
    statement = parseUpload(bytes);
  } catch (error) {
    if (error instanceof ParseError) throw error;
    throw new ParseError("could not read this file");
  }
  const ids: number[] = [];
  let skipped = 0;
  let rulesApplied = 0;
  const seen = new Map<string, number>();

  db.exec("BEGIN");
  try {
    for (const raw of statement.transactions) {
      const detected = bitInfo(raw.description, raw.notes);
      const row = {
        ...raw,
        isBit: raw.isBit || detected.isBit,
        payeeName: raw.payeeName ?? detected.payeeName,
      };
      const identity = row.externalId
        ? `${statement.provider}|id|${row.externalId}`
        : [
            statement.provider,
            row.date,
            row.amount.toFixed(2),
            row.description,
            row.valueDate ?? "",
            row.cardLast4 ?? "",
          ].join("|");
      const occurrence = row.externalId ? 0 : (seen.get(identity) ?? 0);
      if (!row.externalId) seen.set(identity, occurrence + 1);
      const hash = sha256(row.externalId ? identity : `${identity}|${occurrence}`);
      const duplicate = db.prepare("SELECT id FROM transactions WHERE hash = ?").get(hash);
      if (duplicate) {
        skipped += 1;
        continue;
      }
      const applied = applyRule(db, row);
      if (applied.matched) rulesApplied += 1;
      const cardId = cardIdFor(db, row.cardLast4, row.cardName);
      const inserted = db
        .prepare(
          `INSERT INTO transactions (
             source, card_id, date, amount, currency, description, notes,
             category, project_id, is_bit, payee_name, hash
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          statement.source,
          cardId,
          row.date,
          row.amount,
          row.currency,
          row.description,
          row.notes,
          applied.category,
          applied.projectId,
          row.isBit ? 1 : 0,
          row.payeeName,
          hash,
        );
      ids.push(Number(inserted.lastInsertRowid));
    }
    const recorded = db
      .prepare(
        "INSERT INTO imports (filename, file_hash, source, transactions_count) VALUES (?, ?, ?, ?)",
      )
      .run(filename, fileHash, statement.source, ids.length);
    db.exec("COMMIT");
    return {
      duplicate_file: false,
      import_id: Number(recorded.lastInsertRowid),
      filename,
      parsed: statement.transactions.length,
      inserted: ids.length,
      skipped_duplicates: skipped,
      rules_applied: rulesApplied,
      ids,
    };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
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

export function createTransaction(db: DB, input: TransactionInput) {
  const source = input.source ?? "bank";
  if (source !== "bank" && source !== "credit") {
    throw new ApiError(400, "source must be bank or credit");
  }
  const description = (input.description ?? "").trim();
  const notes = input.notes?.trim() || null;
  const bit = bitInfo(description, notes);
  const applied = applyRule(db, {
    category: input.category ?? null,
    payeeName: bit.payeeName,
    isBit: bit.isBit,
  });
  const projectId = input.project_id ?? applied.projectId;
  try {
    const inserted = db
      .prepare(
        `INSERT INTO transactions (
           source, card_id, date, amount, currency, description, notes,
           category, project_id, is_bit, payee_name, hash
         ) VALUES (?, ?, ?, ?, 'ILS', ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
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
      );
    return getTransaction(db, Number(inserted.lastInsertRowid));
  } catch (error) {
    rethrowConstraint(error);
  }
}

export type TransactionPatch = {
  project_id?: number | null;
  category?: string | null;
  notes?: string | null;
};

export function updateTransaction(db: DB, id: number, patch: TransactionPatch) {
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
    const result = db.prepare(`UPDATE transactions SET ${sets.join(", ")} WHERE id = ?`).run(...params);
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

export function listTransactions(db: DB, query: TransactionQuery) {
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
    const like = `%${query.q.replace(/[\\%_]/g, "\\$&")}%`;
    where.push(
      `(t.description LIKE ? ESCAPE '\\' OR IFNULL(t.notes, '') LIKE ? ESCAPE '\\' OR IFNULL(t.payee_name, '') LIKE ? ESCAPE '\\' OR IFNULL(t.category, '') LIKE ? ESCAPE '\\')`,
    );
    params.push(like, like, like, like);
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const total = db.prepare(`SELECT COUNT(*) AS n FROM transactions t ${clause}`).get(...params) as {
    n: number;
  };
  const transactions = db
    .prepare(
      `SELECT t.*, c.last4 AS card_last4, c.name AS card_name, c.label AS card_label, p.name AS project_name
       FROM transactions t
       LEFT JOIN cards c ON c.id = t.card_id
       LEFT JOIN projects p ON p.id = t.project_id
       ${clause}
       ORDER BY t.date DESC, t.id DESC
       LIMIT ? OFFSET ?`,
    )
    .all(...params, query.limit, query.offset);
  return { transactions, total: Number(total.n) };
}

export function getTransaction(db: DB, id: number) {
  const row = db
    .prepare(
      `SELECT t.*, c.last4 AS card_last4, c.name AS card_name, c.label AS card_label, p.name AS project_name
       FROM transactions t
       LEFT JOIN cards c ON c.id = t.card_id
       LEFT JOIN projects p ON p.id = t.project_id
       WHERE t.id = ?`,
    )
    .get(id);
  if (!row) throw new ApiError(404, "transaction not found");
  return row;
}

export function listCards(db: DB) {
  return db.prepare("SELECT * FROM cards ORDER BY id").all();
}

export function createCard(
  db: DB,
  input: {
    last4: string;
    name?: string | null;
    label?: string | null;
    issuer?: string | null;
    color?: string | null;
  },
) {
  if (!/^\d{4}$/.test(input.last4)) throw new ApiError(400, "last4 must be 4 digits");
  const existing = db.prepare("SELECT * FROM cards WHERE last4 = ?").get(input.last4);
  if (existing) throw new ApiError(409, "card already exists");
  const inserted = db
    .prepare("INSERT INTO cards (last4, name, label, issuer, color) VALUES (?, ?, ?, ?, ?)")
    .run(input.last4, input.name ?? null, input.label ?? null, input.issuer ?? null, input.color ?? null);
  return db.prepare("SELECT * FROM cards WHERE id = ?").get(Number(inserted.lastInsertRowid));
}

export function updateCard(db: DB, id: number, patch: { label?: string | null }) {
  if (!("label" in patch)) throw new ApiError(400, "nothing to update");
  const result = db.prepare("UPDATE cards SET label = ? WHERE id = ?").run(patch.label ?? null, id);
  if (result.changes === 0) throw new ApiError(404, "card not found");
  return db.prepare("SELECT * FROM cards WHERE id = ?").get(id);
}

export function listProjects(db: DB) {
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

export function createProject(
  db: DB,
  input: { name: string; color?: string | null; icon?: string | null },
) {
  const inserted = db
    .prepare("INSERT INTO projects (name, color, icon) VALUES (?, ?, ?)")
    .run(input.name, input.color ?? null, input.icon ?? null);
  return db.prepare("SELECT * FROM projects WHERE id = ?").get(Number(inserted.lastInsertRowid));
}

export function updateProject(
  db: DB,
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
  const result = db.prepare(`UPDATE projects SET ${sets.join(", ")} WHERE id = ?`).run(...params);
  if (result.changes === 0) throw new ApiError(404, "project not found");
  return db.prepare("SELECT * FROM projects WHERE id = ?").get(id);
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

export function createGoal(db: DB, input: GoalInput) {
  if (input.type !== "project" && input.type !== "monthly") {
    throw new ApiError(400, "type must be project or monthly");
  }
  if (input.type === "project" && !input.project_id) {
    throw new ApiError(400, "a project goal needs project_id");
  }
  try {
    const inserted = db
      .prepare(
        `INSERT INTO goals (name, type, project_id, target_amount, period, start_date, end_date)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.name,
        input.type,
        input.project_id ?? null,
        money(input.target_amount),
        input.period ?? null,
        input.start_date ?? null,
        input.end_date ?? null,
      );
    return goalWithProgress(db, Number(inserted.lastInsertRowid));
  } catch (error) {
    rethrowConstraint(error);
  }
}

export function listGoals(db: DB) {
  const rows = db.prepare("SELECT id FROM goals ORDER BY id").all() as { id: number }[];
  return rows.map((row) => goalWithProgress(db, Number(row.id)));
}

export function listRules(db: DB) {
  return db.prepare("SELECT * FROM relationship_rules ORDER BY id").all();
}

export function createRule(
  db: DB,
  input: {
    payee_name: string;
    project_id?: number | null;
    category?: string | null;
    match_exact_amount?: boolean;
  },
) {
  try {
    const inserted = db
      .prepare(
        `INSERT INTO relationship_rules (payee_name, project_id, category, match_exact_amount)
         VALUES (?, ?, ?, ?)`,
      )
      .run(
        input.payee_name.trim(),
        input.project_id ?? null,
        input.category ?? null,
        input.match_exact_amount ? 1 : 0,
      );
    return db.prepare("SELECT * FROM relationship_rules WHERE id = ?").get(Number(inserted.lastInsertRowid));
  } catch (error) {
    rethrowConstraint(error);
  }
}

export function deleteRule(db: DB, id: number) {
  const result = db.prepare("DELETE FROM relationship_rules WHERE id = ?").run(id);
  if (result.changes === 0) throw new ApiError(404, "rule not found");
}

export function listImports(db: DB) {
  return db.prepare("SELECT * FROM imports ORDER BY id DESC").all();
}

export function monthSummary(db: DB, month: string) {
  const from = `${month}-01`;
  const to = `${month}-31`;
  const totals = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END), 0) AS spent,
         COALESCE(SUM(CASE WHEN amount < 0 THEN -amount ELSE 0 END), 0) AS income,
         COALESCE(SUM(amount), 0) AS net,
         COUNT(*) AS count
       FROM transactions
       WHERE date >= ? AND date <= ?`,
    )
    .get(from, to) as { spent: number; income: number; net: number; count: number };
  const byCategory = db
    .prepare(
      `SELECT COALESCE(category, 'Uncategorized') AS category,
              ROUND(SUM(amount), 2) AS total,
              COUNT(*) AS count
       FROM transactions
       WHERE date >= ? AND date <= ? AND amount > 0
       GROUP BY category
       ORDER BY total DESC`,
    )
    .all(from, to);
  const byProject = db
    .prepare(
      `SELECT p.id, p.name, ROUND(SUM(t.amount), 2) AS total, COUNT(t.id) AS count
       FROM transactions t
       JOIN projects p ON p.id = t.project_id
       WHERE t.date >= ? AND t.date <= ?
       GROUP BY p.id
       ORDER BY total DESC`,
    )
    .all(from, to);
  return {
    month,
    spent: money(totals.spent),
    income: money(totals.income),
    net: money(totals.net),
    count: Number(totals.count),
    by_category: byCategory,
    by_project: byProject,
  };
}

function goalWithProgress(db: DB, id: number) {
  const goal = db.prepare("SELECT * FROM goals WHERE id = ?").get(id) as {
    id: number;
    type: string;
    project_id: number | null;
    target_amount: number;
    start_date: string | null;
    end_date: string | null;
  };
  let spent = 0;
  if (goal.type === "project" && goal.project_id) {
    const row = db
      .prepare(
        `SELECT COALESCE(SUM(amount), 0) AS spent
         FROM transactions
         WHERE project_id = ?
           AND (? IS NULL OR date >= ?)
           AND (? IS NULL OR date <= ?)`,
      )
      .get(goal.project_id, goal.start_date, goal.start_date, goal.end_date, goal.end_date) as {
      spent: number;
    };
    spent = row.spent;
  } else if (goal.type === "monthly") {
    const month = currentMonth();
    const row = db
      .prepare(
        `SELECT COALESCE(SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END), 0) AS spent
         FROM transactions
         WHERE date >= ? AND date <= ?`,
      )
      .get(`${month}-01`, `${month}-31`) as { spent: number };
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

function applyRule(
  db: DB,
  row: Pick<CanonicalTransaction, "category" | "payeeName" | "isBit">,
): { category: string | null; projectId: number | null; matched: boolean } {
  if (!row.payeeName) return { category: row.category, projectId: null, matched: false };
  const rule = db
    .prepare(
      "SELECT project_id, category FROM relationship_rules WHERE payee_name = ? ORDER BY id DESC LIMIT 1",
    )
    .get(row.payeeName) as Rule | undefined;
  if (!rule) return { category: row.category, projectId: null, matched: false };
  return {
    category: rule.category || row.category,
    projectId: rule.project_id,
    matched: true,
  };
}

function cardIdFor(db: DB, last4: string | null, cardName: string | null): number | null {
  if (!last4 || !/^\d{4}$/.test(last4)) return null;
  const existing = db.prepare("SELECT id, name FROM cards WHERE last4 = ?").get(last4) as
    | { id: number; name: string | null }
    | undefined;
  if (existing) {
    if (!existing.name && cardName) {
      db.prepare("UPDATE cards SET name = ?, issuer = COALESCE(issuer, ?) WHERE id = ?").run(
        cardName,
        issuerFromName(cardName),
        existing.id,
      );
    }
    return Number(existing.id);
  }
  const inserted = db
    .prepare("INSERT INTO cards (last4, name, issuer) VALUES (?, ?, ?)")
    .run(last4, cardName, issuerFromName(cardName));
  return Number(inserted.lastInsertRowid);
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
