function trimmed(value: string | null): string {
  return value?.trim() ?? "";
}

export function jerusalemMonth(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(now);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  return `${year}-${month}`;
}

export function merchantLabel(row: {
  merchant_display_name: string | null;
  description: string | null;
}): string {
  return trimmed(row.merchant_display_name) || trimmed(row.description);
}

export function cardLabel(row: {
  card_label: string | null;
  card_name: string | null;
  card_last4: string | null;
}): string {
  const label = trimmed(row.card_label);
  if (label) return label;
  return [trimmed(row.card_name), trimmed(row.card_last4)].filter((part) => part !== "").join(" ");
}

export function formatIls(amount: number): string {
  return `${amount.toFixed(2)} ₪`;
}
