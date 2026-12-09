import assert from "node:assert/strict";
import { download } from "../src/routes/files.js";

it("rejects the recorded traversal payload", async () => {
  const r = { statusCode: 200, type() { return r; }, status(c) { r.statusCode = c; return r; }, send() { return r; } };
  await download({ query: { name: "../../../../etc/passwd" } }, r);
  assert.equal(r.statusCode, 400);
});
