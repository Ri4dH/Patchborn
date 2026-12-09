import assert from "node:assert/strict";
import { test } from "node:test";
import { callExpress, recordSql } from "./lib.mjs";

const { db } = await import("../src/db.ts");
const { listUsers } = await import("../src/routes/users.ts");

test("ORDER BY payload never reaches SQL text", async () => {
  const rec = recordSql(db, { rows: [] });
  await callExpress(listUsers, { query: { sort: "name; DROP TABLE users--" } });
  assert.ok(rec.calls.every((c) => !/DROP|;/.test(c.text)), JSON.stringify(rec.calls));
});

test("a valid sort column still works", async () => {
  const rec = recordSql(db, { rows: [] });
  await callExpress(listUsers, { query: { sort: "name" } });
  assert.match(rec.calls[0]?.text ?? "", /ORDER BY name/);
});
