import assert from "node:assert/strict";
import test from "node:test";
import type { D1Like } from "../lib/sql.ts";
import worker from "../worker.ts";

test("a request with no JWT is 401 and does not touch the database", async () => {
  let prepared = 0;
  const db: D1Like = {
    prepare() {
      prepared += 1;
      throw new Error("DB.prepare was called");
    },
    async batch() {
      throw new Error("DB.batch was called");
    },
    async exec() {
      throw new Error("DB.exec was called");
    },
  };

  const response = await worker.fetch(new Request("https://expenses.example/api/health"), { DB: db });
  assert.equal(response.status, 401);
  assert.equal(prepared, 0);
  assert.deepEqual(await response.json(), { error: "unauthorized" });
});
