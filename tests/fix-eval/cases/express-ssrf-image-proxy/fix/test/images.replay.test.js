const assert = require("node:assert/strict");
const { imageProxy } = require("../src/routes/images");

it("refuses the recorded internal URL", () => {
  let status = 200;
  const res = { status(c) { status = c; return res; }, send() { return res; } };
  imageProxy({ query: { src: "http://10.0.0.12:8500/v1/agent/self" } }, res);
  assert.equal(status, 400);
});
