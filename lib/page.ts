import { cardLabel, formatIls, merchantLabel } from "./present.ts";

const DOUBLE_COUNT =
  "גם החיובים בכרטיס וגם התשלום בבנק נמצאים ברשימה, אז הסכומים סופרים את אותן קניות פעמיים.";

const CSS = `
body{margin:0;font:16px/1.45 Arial,sans-serif;background:#f4f1ea;color:#1d1a16}
main{max-width:40rem;margin:0 auto;padding:1.25rem 1rem 3rem}
h1{font-size:1.5rem;margin:0 0 .8rem}
form{display:flex;gap:.5rem;flex-wrap:wrap;align-items:center;margin:0 0 .8rem}
input,button{font:inherit}
button{background:#1d1a16;color:#fff;border:0;border-radius:.4rem;padding:.35rem .75rem}
.figures{display:flex;gap:.6rem;margin:0 0 .8rem}
.figures p,.notice,.warn,.empty,li{background:#fff;border-radius:.5rem;padding:.7rem .85rem}
.figures p{flex:1;margin:0}
.figures span{display:block;color:#655e55;font-size:.85rem}
.warn{background:#fff4dc}
ul{list-style:none;margin:0;padding:0}
li{display:flex;gap:.6rem;flex-wrap:wrap;margin:0 0 .45rem}
li b{margin-inline-start:auto}
`;

export function renderMonth(input: {
  month: string;
  summary: { spent: number; income: number; net: number; both_sources: boolean };
  transactions: Array<{
    date: string;
    amount: number;
    description: string | null;
    merchant_display_name: string | null;
    card_label: string | null;
    card_name: string | null;
    card_last4: string | null;
    payee_name: string | null;
    category: string | null;
    is_bit: number;
  }>;
  cards: Array<{ id: number; last4: string; name: string | null; label: string | null }>;
  notice: string | null;
  q?: string;
}): string {
  const rows = input.transactions.map(renderRow).join("");
  const cards = input.cards.map((card) => renderCard(card, input.month)).join("");
  const notice = input.notice ? `<p class="notice">${esc(input.notice)}</p>` : "";
  const warning = input.summary.both_sources ? `<p class="warn">${DOUBLE_COUNT}</p>` : "";
  const list = rows ? `<ul>${rows}</ul>` : `<p class="empty">אין חיובים בחודש הזה</p>`;
  return `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>הוצאות</title>
<style>${CSS}</style>
</head>
<body>
<main>
<h1>הוצאות</h1>
<form method="get" action="/">
<input type="month" name="month" value="${esc(input.month)}">
<input type="search" name="q" value="${esc(input.q ?? "")}">
<button type="submit">חיפוש</button>
</form>
<form method="post" action="/api/import" enctype="multipart/form-data">
<input type="file" name="file">
<button type="submit">טעינת קובץ</button>
</form>
${notice}
<section class="figures">
<p><span>יצא</span><b>${esc(formatIls(input.summary.spent))}</b></p>
<p><span>נכנס</span><b>${esc(formatIls(input.summary.income))}</b></p>
<p><span>נטו</span><b>${esc(formatIls(input.summary.net))}</b></p>
</section>
${warning}
${cards}
${list}
</main>
</body>
</html>`;
}

function renderRow(row: {
  date: string;
  amount: number;
  description: string | null;
  merchant_display_name: string | null;
  card_label: string | null;
  card_name: string | null;
  card_last4: string | null;
  payee_name: string | null;
  category: string | null;
  is_bit: number;
}): string {
  const card = cardLabel(row);
  const category = row.category?.trim() ?? "";
  const payee = row.is_bit ? (row.payee_name?.trim() ?? "") : "";
  return `<li><time datetime="${esc(row.date)}">${esc(row.date)}</time><span>${esc(merchantLabel(row))}</span>${
    card ? `<span>${esc(card)}</span>` : ""
  }${category ? `<span>${esc(category)}</span>` : ""}${payee ? `<span>${esc(payee)}</span>` : ""}<b>${esc(
    formatIls(row.amount),
  )}</b></li>`;
}

function renderCard(
  card: { id: number; last4: string; name: string | null; label: string | null },
  month: string,
): string {
  const shown = cardLabel({ card_label: card.label, card_name: card.name, card_last4: card.last4 });
  return `<form method="post" action="/api/cards/${card.id}">${shown ? `<span>${esc(shown)}</span>` : ""}<input name="label" value="${esc(
    card.label ?? "",
  )}"><input type="hidden" name="month" value="${esc(month)}"><button type="submit">שמירה</button></form>`;
}

function esc(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}
