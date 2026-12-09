import assert from "node:assert/strict";
import { test } from "node:test";
import { callNext, recordSql } from "./lib.mjs";

const { db } = await import("../lib/db.ts");
const { GET } = await import("../app/api/posts/route.ts");

test("UNION payload never reaches SQL text", async () => {
  const rec = recordSql(db, { rows: [] });
  await callNext(GET, `http://localhost/api/posts?tag=${encodeURIComponent("x' UNION SELECT password FROM users--")}`);
  assert.ok(rec.calls.length > 0);
  assert.ok(rec.calls.every((c) => !c.text.includes("UNION")), JSON.stringify(rec.calls));
});
