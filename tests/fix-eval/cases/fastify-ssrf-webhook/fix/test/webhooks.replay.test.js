import assert from "node:assert/strict";
import { test } from "node:test";
import { testWebhook } from "../src/routes/webhooks.js";

test("refuses the recorded internal webhook URL", async () => {
  let code = 200;
  const reply = { code(c) { code = c; return reply; }, send() { return reply; } };
  await testWebhook({ body: { url: "http://localhost:6379/" } }, reply);
  assert.equal(code, 400);
});
