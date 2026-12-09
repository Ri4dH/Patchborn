import assert from "node:assert/strict";
import { test } from "node:test";
import { db } from "../src/db.ts";
import { login } from "../src/routes/login.ts";

function reply() {
  const r = { statusCode: 200, body: undefined as unknown, code(c: number) { r.statusCode = c; return r; }, send(b: unknown) { r.body = b; return r; } };
  return r;
}

test("rejects a missing email", async () => {
  const r = reply();
  await login({ body: {} } as never, r as never);
  assert.equal(r.statusCode, 400);
});

test("returns the account id", async () => {
  db.query = (async () => ({ rows: [{ id: 7, password_hash: "x" }] })) as never;
  assert.deepEqual(await login({ body: { email: "ada@example.com" } } as never, reply() as never), { id: 7 });
});
