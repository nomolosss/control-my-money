import { emptyTransaction, type CanonicalStatement, type CanonicalTransaction } from "./canonical.ts";
import { money } from "./import-max.ts";

// israeli-bank-scrapers uses the bank's sign: money out is negative.
// The ledger uses the opposite: money out is positive.

export type ScrapedTxn = {
  date: string;
  processedDate: string;
  chargedAmount: number;
  description: string;
  memo?: string | null;
  category?: string | null;
  status?: string;
};

export type ScrapedAccount = {
  accountNumber: string;
  txns: ScrapedTxn[];
};

export function monthsAgo(months: number, now: Date): Date {
  const formatted = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const [year, month, day] = formatted.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 - months, day));
}

export function jerusalemDate(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

function last4(accountNumber: string): string | null {
  const digits = accountNumber.replace(/\D/g, "");
  if (digits.length < 4) return null;
  return digits.slice(-4);
}

function oneTransaction(source: "bank" | "credit", accountNumber: string, txn: ScrapedTxn): CanonicalTransaction | null {
  if (txn.status === "pending") return null;
  if (!Number.isFinite(txn.chargedAmount)) return null;
  const date = jerusalemDate(txn.date);
  const processed = jerusalemDate(txn.processedDate);
  const description = txn.description.trim();
  const memo = txn.memo?.trim() || null;
  const bit = /bit|ביט/i.test(description);
  const payee = bit && memo ? memo.replace(/^למי:\s*/, "").trim() : null;
  return emptyTransaction({
    date,
    amount: money(-txn.chargedAmount),
    description,
    notes: bit && payee ? `למי: ${payee}` : null,
    category: txn.category?.trim() || null,
    valueDate: source === "bank" ? processed : null,
    cardLast4: source === "credit" ? last4(accountNumber) : null,
    isBit: bit,
    payeeName: payee,
  });
}

export function toStatement(provider: "discount" | "max", accounts: ScrapedAccount[]): CanonicalStatement {
  const source = provider === "max" ? "credit" : "bank";
  const transactions: CanonicalTransaction[] = [];
  for (const account of accounts) {
    for (const txn of account.txns) {
      const row = oneTransaction(source, account.accountNumber, txn);
      if (row) transactions.push(row);
    }
  }
  return { provider, source, transactions };
}
