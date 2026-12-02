import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { openDatabase } from "../lib/db.ts";
import { route } from "../lib/router.ts";
import { sqliteSql } from "../lib/sql.ts";

const canonical = readFileSync(new URL("../sources/canonical.example.json", import.meta.url));

function database() {
  return sqliteSql(openDatabase(":memory:"));
}

function call(db: ReturnType<typeof database>, path: string, init?: RequestInit) {
  return route(db, new Request(`http://127.0.0.1${path}`, init));
}

test("GET /api/health reports ok", async () => {
  const response = await call(database(), "/api/health");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
});

test("a raw import inserts the canonical file and rejects the same bytes", async () => {
  const db = database();
  const first = await call(db, "/api/import?filename=a.json", { method: "POST", body: canonical });
  assert.equal(first.status, 201);
  assert.equal((await first.json()).inserted, 2);

  const again = await call(db, "/api/import?filename=a.json", { method: "POST", body: canonical });
  assert.equal(again.status, 409);
  assert.equal((await again.json()).duplicate_file, true);
});

test("a multipart upload redirects with the inserted count", async () => {
  const db = database();
  const form = new FormData();
  form.set("file", new File([canonical], "canonical.example.json", { type: "application/json" }));
  const uploaded = await call(db, "/api/import", { method: "POST", body: form });
  assert.equal(uploaded.status, 303);
  assert.match(uploaded.headers.get("location") ?? "", /inserted=2/);

  const duplicate = await call(db, "/api/import", { method: "POST", body: form });
  assert.equal(duplicate.status, 303);
  assert.match(duplicate.headers.get("location") ?? "", /duplicate=1/);
});

test("a multipart filename keeps only the base name", async () => {
  const db = database();
  const form = new FormData();
  form.set("file", new File([canonical], "דוח/../שכר.json", { type: "application/json" }));
  const uploaded = await call(db, "/api/import", { method: "POST", body: form });
  assert.equal(uploaded.status, 303);

  const listed = await call(db, "/api/imports");
  assert.equal(listed.status, 200);
  const body = await listed.json();
  assert.equal(body.imports[0].filename, "שכר.json");
});

test("a body over 15 MiB is rejected before import", async () => {
  const response = await call(database(), "/api/import", {
    method: "POST",
    body: Buffer.alloc(15 * 1024 * 1024 + 1),
  });
  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), { error: "file is too large" });
});

test("PATCH /api/cards/:id changes the label and leaves the name", async () => {
  const db = database();
  const created = await call(db, "/api/cards", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ last4: "8110", name: "max executive" }),
  });
  assert.equal(created.status, 201);
  const card = await created.json();

  const patched = await call(db, `/api/cards/${card.id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ label: "אשראי של אישתי" }),
  });
  assert.equal(patched.status, 200);
  const body = await patched.json();
  assert.equal(body.name, "max executive");
  assert.equal(body.label, "אשראי של אישתי");
});

test("an empty card form label clears it and redirects", async () => {
  const db = database();
  const created = await call(db, "/api/cards", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ last4: "8110", name: "max executive", label: "אשראי של אישתי" }),
  });
  const card = await created.json();
  const params = new URLSearchParams({ label: "", month: "2026-11" });
  const cleared = await call(db, `/api/cards/${card.id}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: params,
  });
  assert.equal(cleared.status, 303);
  assert.match(cleared.headers.get("location") ?? "", /\/\?month=2026-11/);

  const listed = await call(db, "/api/cards");
  assert.equal((await listed.json()).cards[0].label, null);
});
