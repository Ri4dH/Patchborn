const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createThumbnail } = require("../src/routes/thumbnails");

test("rejects a missing name", async () => {
  let status = 200;
  const res = { status(c) { status = c; return res; }, json() { return res; } };
  await createThumbnail({ body: {} }, res);
  assert.equal(status, 400);
});
