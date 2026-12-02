import { emptyTransaction, type CanonicalStatement } from "./canonical.ts";
import { ParseError } from "./errors.ts";
import { bitInfo, money, parseAmount, parseDate } from "./import-max.ts";

// shortcut: Discount's אסמכתה in this export is a row counter, not a stable id.
// Re-imports match on date, amount, description, and value date.

export function parseDiscountStatement(text: string): CanonicalStatement {
  const lines = text.split(/\r?\n/).map((line) => line.replace(/^\uFEFF/, "")).filter((line) => line.trim());
  const headerIndex = lines.findIndex((line) => line.includes("תאריך") && line.includes("תיאור התנועה"));
  if (headerIndex < 0) throw new ParseError("This file is not a Discount statement.");

  const header = lines[headerIndex].split("\t").map((cell) => cell.trim());
  const column = (title: string) => header.indexOf(title);
  const dateColumn = column("תאריך");
  const valueColumn = column("יום ערך");
  const descriptionColumn = column("תיאור התנועה");
  const amountColumn = header.findIndex((cell) => cell.startsWith("זכות/חובה"));
  if (dateColumn < 0 || descriptionColumn < 0 || amountColumn < 0) {
    throw new ParseError("Discount statement is missing date, description, or amount.");
  }
  const channelColumn = column("ערוץ ביצוע");
  const feeColumn = column("עמלה");

  const transactions = [];
  for (const line of lines.slice(headerIndex + 1)) {
    const cells = line.split("\t");
    const date = parseDate(cells[dateColumn]?.trim());
    const parsedAmount = parseAmount(cells[amountColumn]?.trim());
    if (!date || parsedAmount == null) continue;
    const description = (cells[descriptionColumn] ?? "").trim();
    const valueDate = valueColumn >= 0 ? parseDate(cells[valueColumn]?.trim()) : null;
    // Discount writes money out as negative. The ledger stores money out as positive.
    const amount = money(-parsedAmount);
    const notes = discountNotes({
      valueDate: valueDate && valueDate !== date ? valueDate : null,
      fee: cell(cells, feeColumn),
      channel: cell(cells, channelColumn),
    });
    const bit = bitInfo(description, notes);
    transactions.push(
      emptyTransaction({
        date,
        amount,
        description,
        notes,
        valueDate,
        isBit: bit.isBit,
        payeeName: bit.payeeName,
      }),
    );
  }

  return { provider: "discount", source: "bank", transactions };
}

function cell(cells: string[], index: number): string | null {
  if (index < 0) return null;
  const value = cells[index]?.trim();
  return value ? value : null;
}

function discountNotes(input: { valueDate: string | null; fee: string | null; channel: string | null }): string | null {
  const parts: string[] = [];
  if (input.valueDate) parts.push(`יום ערך ${input.valueDate}`);
  if (input.fee && input.fee !== "ערוץ ישיר") parts.push(input.fee);
  if (input.channel) parts.push(input.channel);
  return parts.length ? parts.join(" · ") : null;
}
