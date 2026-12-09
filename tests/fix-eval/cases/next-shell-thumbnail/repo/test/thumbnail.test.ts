import assert from "node:assert/strict";
import { test } from "node:test";
import { POST } from "../app/api/thumbnail/route.ts";

test("requires a file", async () => {
  const res = await POST(new Request("http://localhost/api/thumbnail", { method: "POST", body: "{}" }));
  assert.equal(res.status, 400);
});
