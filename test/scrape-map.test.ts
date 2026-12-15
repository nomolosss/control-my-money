import assert from "node:assert/strict";
import test from "node:test";
import { monthsAgo, toStatement } from "../lib/scrape-map.ts";

test("a Discount charge becomes an expense and keeps the value date", () => {
  const statement = toStatement("discount", [
    {
      accountNumber: "123-456",
      txns: [
        {
          date: "2026-12-01T22:00:00.000Z",
          processedDate: "2026-12-02T22:00:00.000Z",
          chargedAmount: -40,
          description: "מקס איט פי חיוב",
          status: "completed",
        },
        {
          date: "2026-12-01T22:00:00.000Z",
          processedDate: "2026-12-01T22:00:00.000Z",
          chargedAmount: -15,
          description: "קפה",
          status: "pending",
        },
      ],
    },
  ]);

  assert.equal(statement.source, "bank");
  assert.equal(statement.transactions.length, 1);
  assert.equal(statement.transactions[0].date, "2026-12-02");
  assert.equal(statement.transactions[0].valueDate, "2026-12-03");
  assert.equal(statement.transactions[0].amount, 40);
  assert.equal(statement.transactions[0].cardLast4, null);
});

test("a Max Bit purchase keeps the card and the recipient", () => {
  const statement = toStatement("max", [
    {
      accountNumber: "458012348110",
      txns: [
        {
          date: "2026-11-15T22:00:00.000Z",
          processedDate: "2026-11-16T22:00:00.000Z",
          chargedAmount: -300,
          description: 'העברה ב BIT בנה"פ',
          memo: "למי: נועה",
          category: "העברת כספים",
          status: "completed",
        },
      ],
    },
  ]);

  assert.equal(statement.source, "credit");
  const row = statement.transactions[0];
  assert.equal(row.date, "2026-11-16");
  assert.equal(row.valueDate, null);
  assert.equal(row.amount, 300);
  assert.equal(row.cardLast4, "8110");
  assert.equal(row.isBit, true);
  assert.equal(row.payeeName, "נועה");
  assert.equal(row.notes, "למי: נועה");
  assert.equal(row.category, "העברת כספים");
});

test("three months back is a Jerusalem calendar date", () => {
  const start = monthsAgo(3, new Date("2026-12-03T12:00:00.000Z"));
  assert.equal(start.toISOString().slice(0, 10), "2026-09-03");
});
