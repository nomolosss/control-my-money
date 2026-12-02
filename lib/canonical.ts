import { ParseError } from "./errors.ts";

// One statement shape for every bank and card. Parsers fill this. The loader
// does not care which file it came from.

export type CanonicalTransaction = {
  date: string;
  amount: number;
  currency: string;
  description: string;
  notes: string | null;
  category: string | null;
  valueDate: string | null;
  externalId: string | null;
  cardLast4: string | null;
  cardName: string | null;
  isBit: boolean;
  payeeName: string | null;
};

export type CanonicalStatement = {
  provider: string;
  source: "credit" | "bank";
  transactions: CanonicalTransaction[];
};

export function emptyTransaction(partial: {
  date: string;
  amount: number;
  description: string;
  currency?: string;
  notes?: string | null;
  category?: string | null;
  valueDate?: string | null;
  externalId?: string | null;
  cardLast4?: string | null;
  cardName?: string | null;
  isBit?: boolean;
  payeeName?: string | null;
}): CanonicalTransaction {
  return {
    date: partial.date,
    amount: partial.amount,
    currency: partial.currency ?? "ILS",
    description: partial.description,
    notes: partial.notes ?? null,
    category: partial.category ?? null,
    valueDate: partial.valueDate ?? null,
    externalId: partial.externalId ?? null,
    cardLast4: partial.cardLast4 ?? null,
    cardName: partial.cardName ?? null,
    isBit: partial.isBit ?? false,
    payeeName: partial.payeeName ?? null,
  };
}

export function parseCanonicalJson(text: string): CanonicalStatement {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new ParseError("invalid JSON");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ParseError("JSON body must be an object");
  }
  const body = value as Record<string, unknown>;
  const provider = requireProvider(body.provider);
  if (body.source !== "credit" && body.source !== "bank") {
    throw new ParseError("source must be credit or bank");
  }
  if (!Array.isArray(body.transactions)) throw new ParseError("transactions must be an array");

  const transactions = body.transactions.map((row, index) => {
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      throw new ParseError(`transaction ${index} must be an object`);
    }
    const tx = row as Record<string, unknown>;
    const date = requireIsoDate(tx.date, `transaction ${index} date`);
    if (typeof tx.amount !== "number" || !Number.isFinite(tx.amount)) {
      throw new ParseError(`transaction ${index} amount must be a number`);
    }
    if (typeof tx.description !== "string") {
      throw new ParseError(`transaction ${index} description must be a string`);
    }
    const cardLast4 = optionalText(tx.card_last4);
    if (cardLast4 && !/^\d{4}$/.test(cardLast4)) {
      throw new ParseError(`transaction ${index} card_last4 must be 4 digits`);
    }
    return emptyTransaction({
      date,
      amount: Math.round(tx.amount * 100) / 100,
      currency: optionalText(tx.currency) ?? "ILS",
      description: tx.description.trim(),
      notes: optionalText(tx.notes),
      category: optionalText(tx.category),
      valueDate: tx.value_date == null ? null : requireIsoDate(tx.value_date, `transaction ${index} value_date`),
      externalId: optionalText(tx.external_id),
      cardLast4,
      cardName: optionalText(tx.card_name),
      isBit: Boolean(tx.is_bit),
      payeeName: optionalText(tx.payee_name),
    });
  });

  return { provider, source: body.source, transactions };
}

function requireProvider(value: unknown): string {
  if (typeof value !== "string" || !/^[a-z0-9][a-z0-9_-]{0,40}$/.test(value)) {
    throw new ParseError("provider must be a short lowercase name, such as discount");
  }
  return value;
}

function requireIsoDate(value: unknown, label: string): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new ParseError(`${label} must be YYYY-MM-DD`);
  }
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new ParseError(`${label} must be YYYY-MM-DD`);
  }
  return value;
}

function optionalText(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value !== "string") throw new ParseError("text fields must be strings");
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
}
