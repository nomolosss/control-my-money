import assert from "node:assert/strict";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { openDatabase } from "../lib/db.ts";
import { route } from "../lib/router.ts";
import { sqliteSql } from "../lib/sql.ts";

const root = fileURLToPath(new URL("..", import.meta.url));

type Rpc = { id?: number; result?: { content?: { text: string }[]; isError?: boolean; tools?: { name: string }[] }; error?: { message: string } };

function startServer(databasePath: string) {
  const child = spawn("node", ["mcp/server.ts"], {
    cwd: root,
    env: { ...process.env, DATABASE_PATH: databasePath },
    stdio: ["pipe", "pipe", "pipe"],
  }) as ChildProcessWithoutNullStreams;
  let buffer = "";
  let stderr = "";
  const pending: string[] = [];
  const waiters: Array<(line: string) => void> = [];
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    stderr += chunk;
  });
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      const waiter = waiters.shift();
      if (waiter) waiter(line);
      else pending.push(line);
      newline = buffer.indexOf("\n");
    }
  });
  let id = 0;
  return {
    stderr: () => stderr,
    notify(method: string) {
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method })}\n`);
    },
    call(method: string, params?: unknown) {
      const messageId = ++id;
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: messageId, method, params })}\n`);
      return new Promise<Rpc>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`no reply for ${method}\n${stderr}`)), 5000);
        const take = (line: string) => {
          clearTimeout(timer);
          resolve(JSON.parse(line) as Rpc);
        };
        const queued = pending.shift();
        if (queued != null) take(queued);
        else waiters.push(take);
      });
    },
    stop() {
      child.kill();
    },
  };
}

function payload(response: Rpc) {
  assert.equal(response.error, undefined);
  const text = response.result?.content?.[0]?.text;
  assert.equal(typeof text, "string");
  return JSON.parse(text as string) as Record<string, unknown>;
}

test("mcp stores a merchant name and leaves other Bit payees alone", async () => {
  const dir = mkdtempSync(join(tmpdir(), "expenses-mcp-"));
  const databasePath = join(dir, "expenses.db");
  const db = openDatabase(databasePath);
  const insert = db.prepare(
    `INSERT INTO transactions (source, date, amount, description, category, payee_name, is_bit, hash)
     VALUES ('credit', ?, ?, ?, ?, ?, ?, ?)`,
  );
  insert.run("2026-11-02", 40, "קפה עלית", "אוכל", null, 0, "shop-1");
  insert.run("2026-11-03", 18, "קפה עלית", "אוכל", null, 0, "shop-2");
  insert.run("2026-11-04", 300, 'העברה ב BIT בנה"פ', null, "שי קמחי", 1, "bit-1");
  insert.run("2026-11-05", 90, "שופרסל", "אוכל", null, 0, "named-1");
  db.prepare("UPDATE transactions SET merchant_display_name = 'Shufersal' WHERE hash = 'named-1'").run();
  db.close();

  const server = startServer(databasePath);
  try {
    const initialized = await server.call("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "test", version: "0" },
    });
    assert.equal(initialized.result && "protocolVersion" in (initialized.result as object), true);
    server.notify("notifications/initialized");

    const listed = await server.call("tools/list");
    const names = (listed.result?.tools ?? []).map((tool) => tool.name).sort();
    assert.deepEqual(names, ["list_merchants", "set_merchant_enrichment"]);

    const missing = payload(await server.call("tools/call", { name: "list_merchants", arguments: {} }));
    const merchants = missing.merchants as { description: string; payee_name: string | null; count: number }[];
    assert.deepEqual(
      merchants.map((merchant) => [merchant.description, merchant.payee_name, merchant.count]),
      [
        ["קפה עלית", null, 2],
        ['העברה ב BIT בנה"פ', "שי קמחי", 1],
      ],
    );

    const saved = payload(
      await server.call("tools/call", {
        name: "set_merchant_enrichment",
        arguments: {
          description: "קפה עלית",
          merchant_display_name: "Elite Coffee",
          merchant_description: "Coffee shop",
          enrichment_confidence: 0.8,
        },
      }),
    );
    assert.equal(saved.updated, 2);
    assert.equal(saved.merchant_website, null);

    const afterShop = payload(
      await server.call("tools/call", {
        name: "list_merchants",
        arguments: { only_missing: false },
      }),
    );
    const afterRows = afterShop.merchants as {
      description: string;
      payee_name: string | null;
      merchant_display_name: string | null;
    }[];
    assert.equal(afterRows.find((row) => row.description === "קפה עלית")?.merchant_display_name, "Elite Coffee");
    assert.equal(afterRows.find((row) => row.payee_name === "שי קמחי")?.merchant_display_name, null);

    const missed = await server.call("tools/call", {
      name: "set_merchant_enrichment",
      arguments: { description: "אין כזה", merchant_display_name: "Nobody" },
    });
    assert.equal(missed.result?.isError, true);

    const bit = payload(
      await server.call("tools/call", {
        name: "set_merchant_enrichment",
        arguments: {
          description: 'העברה ב BIT בנה"פ',
          payee_name: "שי קמחי",
          merchant_display_name: "Shai Kimchi",
          merchant_website: "https://example.com",
        },
      }),
    );
    assert.equal(bit.updated, 1);

    const withSite = payload(
      await server.call("tools/call", {
        name: "set_merchant_enrichment",
        arguments: {
          description: "קפה עלית",
          merchant_display_name: "Elite Coffee",
          merchant_website: "https://shop.example",
          merchant_description: "Coffee shop",
          enrichment_confidence: 0.8,
        },
      }),
    );
    assert.equal(withSite.updated, 2);
    assert.equal(withSite.merchant_website, "https://shop.example");

    const cleared = payload(
      await server.call("tools/call", {
        name: "set_merchant_enrichment",
        arguments: {
          description: "קפה עלית",
          merchant_display_name: "Elite Coffee",
          merchant_description: "Coffee shop",
          enrichment_confidence: 0.8,
        },
      }),
    );
    assert.equal(cleared.updated, 2);
    assert.equal(cleared.merchant_website, null);

    const afterClear = payload(
      await server.call("tools/call", {
        name: "list_merchants",
        arguments: { only_missing: false },
      }),
    );
    const clearedRows = afterClear.merchants as {
      description: string;
      payee_name: string | null;
      merchant_display_name: string | null;
      merchant_website: string | null;
    }[];
    const clearedShop = clearedRows.find((row) => row.description === "קפה עלית");
    const clearedBit = clearedRows.find((row) => row.payee_name === "שי קמחי");
    assert.equal(clearedShop?.merchant_website, null);
    assert.equal(clearedShop?.merchant_display_name, "Elite Coffee");
    assert.equal(clearedBit?.merchant_display_name, "Shai Kimchi");
    assert.equal(clearedBit?.merchant_website, "https://example.com");
    assert.equal(clearedBit?.payee_name, "שי קמחי");
  } finally {
    server.stop();
  }

  const check = openDatabase(databasePath);
  const rows = check
    .prepare(
      `SELECT description, payee_name, amount, category, merchant_display_name, merchant_website, merchant_description, enrichment_confidence
       FROM transactions ORDER BY amount`,
    )
    .all() as {
    description: string;
    payee_name: string | null;
    amount: number;
    category: string | null;
    merchant_display_name: string | null;
    merchant_website: string | null;
    merchant_description: string | null;
    enrichment_confidence: number | null;
  }[];
  check.close();

  const shops = rows.filter((row) => row.description === "קפה עלית");
  assert.deepEqual(shops.map((row) => row.amount), [18, 40]);
  for (const shop of shops) {
    assert.equal(shop.merchant_display_name, "Elite Coffee");
    assert.equal(shop.merchant_website, null);
    assert.equal(shop.merchant_description, "Coffee shop");
    assert.equal(shop.enrichment_confidence, 0.8);
    assert.equal(shop.category, "אוכל");
  }
  const bitRow = rows.find((row) => row.payee_name === "שי קמחי");
  assert.equal(bitRow?.merchant_display_name, "Shai Kimchi");
  assert.equal(bitRow?.merchant_website, "https://example.com");
  assert.equal(bitRow?.amount, 300);
  const named = rows.find((row) => row.description === "שופרסל");
  assert.equal(named?.merchant_display_name, "Shufersal");
  assert.equal(named?.merchant_website, null);
  assert.equal(
    rows.filter((row) => row.merchant_display_name === "Nobody").length,
    0,
  );
});

test("POST /mcp updates both shop rows and leaves the Bit display name", async () => {
  const db = sqliteSql(openDatabase(":memory:"));
  const insert = `INSERT INTO transactions (source, date, amount, description, category, payee_name, is_bit, hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;
  await db.prepare(insert).bind("credit", "2026-11-02", 40, "קפה עלית", "אוכל", null, 0, "shop-1").run();
  await db.prepare(insert).bind("credit", "2026-11-03", 18, "קפה עלית", "אוכל", null, 0, "shop-2").run();
  await db
    .prepare(insert)
    .bind("credit", "2026-11-04", 300, 'העברה ב BIT בנה"פ', null, "שי קמחי", 1, "bit-1")
    .run();

  const response = await route(
    db,
    new Request("http://127.0.0.1/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "set_merchant_enrichment",
          arguments: {
            description: "קפה עלית",
            merchant_display_name: "Elite Coffee",
            merchant_description: "Coffee shop",
          },
        },
      }),
    }),
  );
  assert.equal(response.status, 200);
  const raw = await response.text();
  const body = JSON.parse(raw) as {
    jsonrpc?: string;
    id?: number;
    result?: { content?: { text?: string }[]; isError?: boolean };
  };
  assert.equal(raw, JSON.stringify(body));
  assert.equal(body.jsonrpc, "2.0");
  assert.equal(body.id, 1);
  assert.equal(body.result?.isError, undefined);
  const saved = JSON.parse(body.result?.content?.[0]?.text ?? "") as { updated?: number };
  assert.equal(saved.updated, 2);

  const rows = await db
    .prepare(
      `SELECT description, payee_name, merchant_display_name
       FROM transactions
       ORDER BY amount`,
    )
    .all();
  const shops = rows.filter((row) => row.description === "קפה עלית");
  assert.deepEqual(
    shops.map((row) => row.merchant_display_name),
    ["Elite Coffee", "Elite Coffee"],
  );
  assert.equal(rows.find((row) => row.payee_name === "שי קמחי")?.merchant_display_name, null);
});

test("POST /mcp accepts a notification with an empty body", async () => {
  const db = sqliteSql(openDatabase(":memory:"));
  const response = await route(
    db,
    new Request("http://127.0.0.1/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    }),
  );
  assert.equal(response.status, 202);
  assert.equal(await response.text(), "");

  const ping = await route(
    db,
    new Request("http://127.0.0.1/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: "ping-1", method: "ping" }),
    }),
  );
  assert.equal(ping.status, 200);
  const raw = await ping.text();
  assert.equal(raw, JSON.stringify({ jsonrpc: "2.0", id: "ping-1", result: {} }));
});
