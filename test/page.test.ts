import assert from "node:assert/strict";
import test from "node:test";
import { openDatabase } from "../lib/db.ts";
import { route } from "../lib/router.ts";
import type { Sql } from "../lib/sql.ts";
import { sqliteSql } from "../lib/sql.ts";
import { createCard, createTransaction, listTransactions, updateCard } from "../lib/store.ts";

const DOUBLE_COUNT =
  "גם החיובים בכרטיס וגם התשלום בבנק נמצאים ברשימה, אז הסכומים סופרים את אותן קניות פעמיים.";

function database() {
  return sqliteSql(openDatabase(":memory:"));
}

async function html(db: Sql, path: string, now?: Date) {
  const response = await route(db, new Request(`http://127.0.0.1${path}`), now);
  return { response, body: await response.text() };
}

async function coffeeCard(db: Sql) {
  const card = (await createCard(db, { last4: "8110", name: "max executive" })) as { id: number };
  const charge = (await createTransaction(db, {
    date: "2026-11-02",
    amount: 40,
    description: "קפה עלית",
    source: "credit",
    card_id: card.id,
    category: "אוכל",
  })) as { id: number };
  return { card, charge };
}

test("an empty month is a Hebrew page with zero spent and no double count", async () => {
  const { response, body } = await html(database(), "/?month=2026-11");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
  assert.match(body, /lang="he"/);
  assert.match(body, /dir="rtl"/);
  assert.match(body, /הוצאות/);
  assert.match(body, /יצא/);
  assert.match(body, /נכנס/);
  assert.match(body, /נטו/);
  assert.match(body, /0\.00 ₪/);
  assert.equal(body.split("0.00 ₪").length - 1, 3);
  assert.match(body, /אין חיובים בחודש הזה/);
  assert.equal(body.includes(DOUBLE_COUNT), false);
  assert.match(body, /<form method="get" action="\/">/);
  assert.match(body, /<input type="month" name="month" value="2026-11">/);
  assert.match(body, /<input type="search" name="q" value="">/);
  assert.match(body, /<button type="submit">חיפוש<\/button>/);
  assert.match(body, /<form method="post" action="\/api\/import" enctype="multipart\/form-data">/);
  assert.match(body, /<input type="file" name="file">/);
  assert.match(body, /<button type="submit">טעינת קובץ<\/button>/);
  assert.match(body, /<style>/);
});

test("a credit charge and a bank charge list the merchant, card, and double count", async () => {
  const db = database();
  const unused = (await createCard(db, { last4: "4242", name: "unused" })) as { id: number };
  const { card } = await coffeeCard(db);
  await createTransaction(db, {
    date: "2026-11-10",
    amount: 15,
    description: "תשלום לכרטיס",
    source: "bank",
  });

  const { body } = await html(db, "/?month=2026-11");
  assert.match(body, /קפה עלית/);
  assert.match(body, /אוכל/);
  assert.match(body, /40\.00 ₪/);
  assert.match(body, /max executive 8110/);
  assert.match(body, /תשלום לכרטיס/);
  assert.equal(body.includes(DOUBLE_COUNT), true);
  assert.match(body, new RegExp(`<form method="post" action="/api/cards/${card.id}">`));
  assert.match(body, /<input name="label" value="">/);
  assert.match(body, /<input type="hidden" name="month" value="2026-11">/);
  assert.equal(body.includes(`/api/cards/${unused.id}`), false);
});

test("GET / without a month uses the Jerusalem month", async () => {
  const { body } = await html(database(), "/", new Date("2026-01-31T22:30:00.000Z"));
  assert.match(body, /<input type="month" name="month" value="2026-02">/);
});

test("an invalid month falls back to the Jerusalem month", async () => {
  const { body } = await html(database(), "/?month=nope", new Date("2026-01-31T22:30:00.000Z"));
  assert.match(body, /<input type="month" name="month" value="2026-02">/);
});

test("a display name and card label replace the statement merchant line", async () => {
  const db = database();
  const { card, charge } = await coffeeCard(db);
  await db.prepare("UPDATE transactions SET merchant_display_name = ? WHERE id = ?").bind("Elite Coffee", charge.id).run();
  await updateCard(db, card.id, { label: "אשראי של אישתי" });

  const { body } = await html(db, "/?month=2026-11");
  assert.match(body, /Elite Coffee/);
  assert.match(body, /אשראי של אישתי/);
  assert.equal(body.includes("קפה עלית"), false);
  assert.match(body, /<input name="label" value="אשראי של אישתי">/);
});

test("a search that matches nothing shows the empty sentence", async () => {
  const db = database();
  await coffeeCard(db);
  const { body } = await html(db, "/?month=2026-11&q=%D7%90%D7%99%D7%9F");
  assert.match(body, /אין חיובים בחודש הזה/);
  assert.equal(body.includes("קפה עלית"), false);
  assert.match(body, /<input type="search" name="q" value="אין">/);
});

test("inserted and skipped query params show the load notice", async () => {
  const { body } = await html(database(), "/?month=2026-11&inserted=2&skipped=1");
  assert.match(body, /נוספו 2, דולגו 1/);
});

test("duplicate=1 shows the already-loaded notice", async () => {
  const { body } = await html(database(), "/?duplicate=1");
  assert.match(body, /הקובץ הזה כבר נטען/);
});

function boundLikePatterns(db: Sql): string[] {
  const patterns: string[] = [];
  const prepare = db.prepare.bind(db);
  db.prepare = (sql: string) => {
    const statement = prepare(sql);
    if (!sql.includes("LIKE")) return statement;
    const bind = statement.bind;
    statement.bind = (...values: unknown[]) => {
      for (const value of values) {
        if (typeof value === "string") patterns.push(value);
      }
      return bind.apply(statement, values);
    };
    return statement;
  };
  return patterns;
}

test("a 60-character search binds a pattern of at most 50 bytes", async () => {
  const db = database();
  const patterns = boundLikePatterns(db);
  await listTransactions(db, { q: "a".repeat(60), limit: 10, offset: 0 });
  assert.ok(patterns.length > 0, "no LIKE pattern was bound");
  const utf8 = new TextEncoder();
  for (const pattern of patterns) {
    const bytes = utf8.encode(pattern).length;
    assert.equal(pattern.startsWith("%") && pattern.endsWith("%"), true, pattern);
    assert.ok(bytes <= 50, `bound pattern is ${bytes} bytes`);
  }
});

test("a Hebrew search under the limit is bound unchanged apart from the surrounding %", async () => {
  const db = database();
  const patterns = boundLikePatterns(db);
  await listTransactions(db, { q: "קפה", limit: 10, offset: 0 });
  assert.ok(patterns.length > 0, "no LIKE pattern was bound");
  for (const pattern of patterns) assert.equal(pattern, "%קפה%");
});

test("a long search still renders the month page", async () => {
  const { response, body } = await html(database(), `/?month=2026-11&q=${"a".repeat(60)}`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /text\/html/);
  assert.match(body, /הוצאות/);
});

test("a Bit row shows the payee", async () => {
  const db = database();
  await createTransaction(db, {
    date: "2026-11-12",
    amount: 70,
    description: "ביט",
    notes: "למי: נועה",
    source: "bank",
  });
  const { body } = await html(db, "/?month=2026-11");
  assert.match(body, /נועה/);
});
