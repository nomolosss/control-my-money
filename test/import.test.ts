import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import * as XLSX from "xlsx";
import { openDatabase } from "../lib/db.ts";
import { importMax, monthSummary } from "../lib/store.ts";

const headers = [
  "תאריך עסקה",
  "שם בית העסק",
  "קטגוריה",
  "4 ספרות אחרונות של כרטיס האשראי",
  "סוג עסקה",
  "סכום חיוב",
  "מטבע חיוב",
  "סכום עסקה מקורי",
  "מטבע עסקה מקורי",
  "תאריך חיוב",
  "הערות",
];

function maxFile(sheets: { name: string; card?: string; rows: unknown[][] }[]) {
  const workbook = XLSX.utils.book_new();
  for (const sheet of sheets) {
    const grid = [
      ["כל המשתמשים (1)"],
      [sheet.card ?? "8110-max executive"],
      ["12/2026"],
      headers,
      ...sheet.rows,
      [],
      ["סך הכל"],
      ["999₪"],
    ];
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(grid), sheet.name);
  }
  return Buffer.from(XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }));
}

function row(
  date: string,
  merchant: string,
  amount: number,
  extra: { category?: string; last4?: string; notes?: string } = {},
) {
  return [
    date,
    merchant,
    extra.category ?? "כללי",
    extra.last4 ?? "8110",
    "רגילה",
    amount,
    "₪",
    amount,
    "₪",
    "10-12-2026",
    extra.notes ?? null,
  ];
}

test("imports both Max sheets and ignores the total row", () => {
  const db = openDatabase(":memory:");
  const file = maxFile([
    {
      name: "עסקאות במועד החיוב",
      rows: [
        row("12-11-2026", "אימופרט מאסטר", 59.9),
        row("19-11-2026", "יו.פי.אס.אי", 27.02),
        row("19-11-2026", "יו.פי.אס.אי", 27.02),
      ],
    },
    {
      name: 'עסקאות חו"ל ומט"ח',
      rows: [row("09-11-2026", "FACEBK *TEST", 76, { category: "פנאי" })],
    },
  ]);

  const result = importMax(db, file, "nov.xlsx");
  assert.equal(result.duplicate_file, false);
  assert.equal(result.parsed, 4);
  assert.equal(result.inserted, 4);
  assert.equal(result.skipped_duplicates, 0);

  const again = importMax(db, file, "nov.xlsx");
  assert.equal(again.duplicate_file, true);
  assert.equal(again.import_id, result.import_id);

  const overlap = maxFile([
    {
      name: "עסקאות במועד החיוב",
      rows: [row("19-11-2026", "יו.פי.אס.אי", 27.02), row("01-12-2026", "חדש", 10)],
    },
  ]);
  const merged = importMax(db, overlap, "dec.xlsx");
  assert.equal(merged.inserted, 1);
  assert.equal(merged.skipped_duplicates, 1);

  const totals = db.prepare("SELECT COUNT(*) AS n, ROUND(SUM(amount), 2) AS total FROM transactions").get() as {
    n: number;
    total: number;
  };
  assert.equal(totals.n, 5);
  assert.equal(totals.total, 199.94);

  const card = db.prepare("SELECT last4, name, issuer FROM cards").get() as {
    last4: string;
    name: string;
    issuer: string;
  };
  assert.equal(card.last4, "8110");
  assert.equal(card.name, "max executive");
  assert.equal(card.issuer, "Max");
});

test("a Bit payee rule sets the category and project", () => {
  const db = openDatabase(":memory:");
  const project = db.prepare("INSERT INTO projects (name) VALUES ('Education')").run();
  db.prepare(
    "INSERT INTO relationship_rules (payee_name, project_id, category) VALUES ('שי קמחי', ?, 'Private Teacher')",
  ).run(Number(project.lastInsertRowid));

  const file = maxFile([
    {
      name: "עסקאות במועד החיוב",
      rows: [
        row("16-11-2026", 'העברה ב BIT בנה"פ', 300, {
          category: "העברת כספים",
          notes: "למי: שי קמחי",
        }),
      ],
    },
  ]);
  const result = importMax(db, file, "bit.xlsx");
  assert.equal(result.rules_applied, 1);
  const saved = db.prepare("SELECT category, project_id, is_bit, payee_name, date FROM transactions").get() as {
    category: string;
    project_id: number;
    is_bit: number;
    payee_name: string;
    date: string;
  };
  assert.equal(saved.category, "Private Teacher");
  assert.equal(saved.project_id, Number(project.lastInsertRowid));
  assert.equal(saved.is_bit, 1);
  assert.equal(saved.payee_name, "שי קמחי");
  assert.equal(saved.date, "2026-11-16");
});

test("rejects a spreadsheet that is not a Max statement", () => {
  const db = openDatabase(":memory:");
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([["Date", "Amount"]]), "Sheet1");
  const bytes = Buffer.from(XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }));
  assert.throws(() => importMax(db, bytes, "other.xlsx"), /not a Max statement/);
  const count = db.prepare("SELECT COUNT(*) AS n FROM transactions").get() as { n: number };
  assert.equal(count.n, 0);
});

test("reads the sample Max export when it is on disk", { skip: !existsSync("max_data_example/transaction-details_export_1796148232562.xlsx") }, () => {
  const db = openDatabase(":memory:");
  const bytes = readFileSync("max_data_example/transaction-details_export_1796148232562.xlsx");
  const result = importMax(db, bytes, "transaction-details.xlsx");
  assert.equal(result.parsed, 10);
  assert.equal(result.inserted, 10);

  const totals = db.prepare("SELECT ROUND(SUM(amount), 2) AS total FROM transactions").get() as { total: number };
  assert.equal(totals.total, 1824.94);

  const bits = db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE payee_name = 'שי קמחי'").get() as {
    n: number;
  };
  assert.equal(bits.n, 3);

  const summary = monthSummary(db, "2026-11");
  assert.equal(summary.spent, 1824.94);
  assert.equal(summary.count, 10);
});
