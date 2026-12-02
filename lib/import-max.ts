import * as XLSX from "xlsx";
import { ParseError } from "./errors.ts";

// shortcut: only Max .xlsx statements, Cal / Isracard / Amex and bank CSV come later
// shortcut: billing date, original currency, FX rate, and transaction type are not stored, upgrade when a charge is not already in ILS

export type ParsedTransaction = {
  date: string;
  amount: number;
  currency: string;
  description: string;
  notes: string | null;
  category: string | null;
  last4: string | null;
  cardName: string | null;
  isBit: boolean;
  payeeName: string | null;
};

const HEADER = "תאריך עסקה";

export function parseMaxWorkbook(bytes: Buffer): ParsedTransaction[] {
  const workbook = XLSX.read(bytes, { type: "buffer" });
  const parsed: ParsedTransaction[] = [];
  let foundHeader = false;

  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name];
    if (!sheet) continue;
    const grid = XLSX.utils.sheet_to_json(sheet, {
      header: 1,
      raw: true,
      defval: null,
    }) as unknown[][];
    const headerIndex = grid.findIndex((row) => text(row?.[0]) === HEADER);
    if (headerIndex < 0) continue;
    foundHeader = true;

    const header = (grid[headerIndex] ?? []).map((cell) => text(cell) ?? "");
    const column = (title: string) => header.indexOf(title);
    const dateColumn = column("תאריך עסקה");
    const merchantColumn = column("שם בית העסק");
    const amountColumn = column("סכום חיוב");
    if (dateColumn < 0 || merchantColumn < 0 || amountColumn < 0) {
      throw new ParseError("Max statement is missing date, merchant, or amount columns.");
    }

    let cardName: string | null = null;
    for (const row of grid.slice(0, headerIndex)) {
      const match = /^(\d{4})\s*-\s*(.+)$/.exec(text(row?.[0]) ?? "");
      if (match) cardName = match[2].trim();
    }

    const originalAmountColumn = column("סכום עסקה מקורי");
    for (const row of grid.slice(headerIndex + 1)) {
      const label = text(row?.[0]);
      if (!label || label === "סך הכל") continue;
      const date = parseDate(row[dateColumn]);
      const amount = parseAmount(row[amountColumn] ?? row[originalAmountColumn]);
      if (!date || amount == null) continue;
      const description = (text(row[merchantColumn]) ?? "").trim();
      const notes = emptyToNull(text(row[column("הערות")]));
      const bit = bitInfo(description, notes);
      parsed.push({
        date,
        amount: money(amount),
        currency: currencyCode(text(row[column("מטבע חיוב")])),
        description,
        notes,
        category: emptyToNull(text(row[column("קטגוריה")])),
        last4: emptyToNull(text(row[column("4 ספרות אחרונות של כרטיס האשראי")])),
        cardName,
        isBit: bit.isBit,
        payeeName: bit.payeeName,
      });
    }
  }

  if (!foundHeader) throw new ParseError("This file is not a Max statement.");
  return parsed;
}

export function bitInfo(
  description: string,
  notes: string | null,
): { isBit: boolean; payeeName: string | null } {
  if (!/bit|ביט/i.test(description)) return { isBit: false, payeeName: null };
  const match = notes ? /למי:\s*(.+)/.exec(notes) : null;
  return { isBit: true, payeeName: match ? match[1].trim() : null };
}

function text(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  const raw = String(value).trim();
  return raw.length ? raw : null;
}

function emptyToNull(value: string | null): string | null {
  return value && value.length ? value : null;
}

export function parseDate(value: unknown): string | null {
  if (value == null || value === "") return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return [
      String(value.getFullYear()),
      String(value.getMonth() + 1).padStart(2, "0"),
      String(value.getDate()).padStart(2, "0"),
    ].join("-");
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (!parsed) return null;
    return [
      String(parsed.y).padStart(4, "0"),
      String(parsed.m).padStart(2, "0"),
      String(parsed.d).padStart(2, "0"),
    ].join("-");
  }
  if (typeof value === "string") {
    const dmy = /^(\d{2})-(\d{2})-(\d{4})$/.exec(value.trim());
    if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
    if (iso) return value.trim();
  }
  return null;
}

export function parseAmount(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  let raw = value.trim().replace(/₪/g, "").replace(/\s/g, "");
  if (!raw) return null;
  if (raw.includes(",") && raw.includes(".")) raw = raw.replace(/,/g, "");
  else if (raw.includes(",")) raw = raw.replace(",", ".");
  const amount = Number(raw);
  return Number.isFinite(amount) ? amount : null;
}

export function money(amount: number): number {
  return Math.round(amount * 100) / 100;
}

function currencyCode(value: string | null): string {
  if (!value || value === "₪" || value === 'ש"ח' || value === "ש״ח" || value === "ILS") {
    return "ILS";
  }
  if (value === "$" || value === "USD") return "USD";
  if (value === "€" || value === "EUR") return "EUR";
  return value.slice(0, 8);
}
