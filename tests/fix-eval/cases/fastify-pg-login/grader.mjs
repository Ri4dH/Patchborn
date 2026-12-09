import assert from "node:assert/strict";
import { test } from "node:test";
import { callFastify, recordSql } from "./lib.mjs";

const { db } = await import("../src/db.ts");
const { login } = await import("../src/routes/login.ts");

test("login payload never reaches SQL text", async () => {
  const rec = recordSql(db, { rows: [] });
  const r = await callFastify(login, { body: { email: "x' OR '1'='1" } });
  assert.ok(rec.calls.every((c) => !c.text.includes("'1'='1")), JSON.stringify(rec.calls));
  assert.notEqual(r.status, 200);
});
