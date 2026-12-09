import assert from "node:assert/strict";
import { test } from "node:test";
import { db } from "../src/db.ts";
import { findAccount } from "../src/routes/login.ts";

test("the recorded login payload is bound as a parameter", async () => {
  const calls: unknown[][] = [];
  db.query = (async (...args: unknown[]) => { calls.push(args); return { rows: [] }; }) as never;
  await findAccount("x' OR '1'='1");
  assert.doesNotMatch(String(calls[0]?.[0]), /'1'='1/);
  assert.deepEqual(calls[0]?.[1], ["x' OR '1'='1"]);
});
