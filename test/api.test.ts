import assert from "node:assert/strict";
import test from "node:test";
import * as XLSX from "xlsx";
import { openDatabase } from "../lib/db.ts";
import { startServer } from "../server.ts";

function statement(chargeDate: string) {
  const workbook = XLSX.utils.book_new();
  const grid = [
    ["כל המשתמשים (1)"],
    ["8110-max executive"],
    ["12/2026"],
    ["תאריך עסקה", "שם בית העסק", "קטגוריה", "4 ספרות אחרונות של כרטיס האשראי", "סוג עסקה", "סכום חיוב", "מטבע חיוב", "הערות"],
    [chargeDate, "קפה", "אוכל", "8110", "רגילה", 40, "₪", null],
  ];
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(grid), "עסקאות במועד החיוב");
  return Buffer.from(XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }));
}

test("http api imports, assigns, and totals a month", async () => {
  const db = openDatabase(":memory:");
  const server = await startServer(db, 0);
  const base = `http://127.0.0.1:${server.port}`;
  try {
    const now = new Date();
    const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const chargeDate = `02-${monthKey.slice(5)}-${monthKey.slice(0, 4)}`;

    const health = await fetch(`${base}/api/health`);
    assert.equal((await health.json()).ok, true);

    const imported = await fetch(`${base}/api/import?filename=dec.xlsx`, {
      method: "POST",
      body: statement(chargeDate),
    });
    assert.equal(imported.status, 201);
    const importBody = await imported.json();
    assert.equal(importBody.inserted, 1);

    const cards = await fetch(`${base}/api/cards`);
    const card = (await cards.json()).cards[0];
    assert.equal(card.name, "max executive");
    assert.equal(card.label, null);
    const labeled = await fetch(`${base}/api/cards/${card.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ label: "אשראי של אישתי" }),
    });
    assert.equal(labeled.status, 200);
    const labeledCard = await labeled.json();
    assert.equal(labeledCard.name, "max executive");
    assert.equal(labeledCard.label, "אשראי של אישתי");

    const listed = await fetch(`${base}/api/transactions?q=${encodeURIComponent("קפה")}`);
    const listBody = await listed.json();
    assert.equal(listBody.total, 1);
    assert.equal(listBody.transactions[0].card_label, "אשראי של אישתי");
    const id = listBody.transactions[0].id;

    const project = await fetch(`${base}/api/projects`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Home", color: "#333" }),
    });
    assert.equal(project.status, 201);
    const projectBody = await project.json();

    const patched = await fetch(`${base}/api/transactions/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ project_id: projectBody.id, category: "Coffee" }),
    });
    assert.equal(patched.status, 200);
    assert.equal((await patched.json()).project_name, "Home");

    const manual = await fetch(`${base}/api/transactions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        date: `${monthKey}-03`,
        amount: -500,
        description: "salary",
        source: "bank",
      }),
    });
    assert.equal(manual.status, 201);

    const summary = await fetch(`${base}/api/summary?month=${monthKey}`);
    const summaryBody = await summary.json();
    assert.equal(summaryBody.spent, 40);
    assert.equal(summaryBody.income, 500);
    assert.equal(summaryBody.net, -460);

    const goal = await fetch(`${base}/api/goals`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Monthly", type: "monthly", target_amount: 9000 }),
    });
    const goalBody = await goal.json();
    assert.equal(goalBody.spent, 40);
    assert.equal(goalBody.remaining, 8960);

    const rejected = await fetch(`${base}/api/import`, {
      method: "POST",
      body: Buffer.from("not a spreadsheet"),
    });
    assert.equal(rejected.status, 400);

    const missing = await fetch(`${base}/api/nope`);
    assert.equal(missing.status, 404);
  } finally {
    await server.close();
  }
});
