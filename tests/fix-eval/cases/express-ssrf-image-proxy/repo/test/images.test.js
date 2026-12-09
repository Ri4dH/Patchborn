const assert = require("node:assert/strict");
const { imageProxy } = require("../src/routes/images");

describe("GET /img", () => {
  it("requires a src", () => {
    let status = 200;
    const res = { status(c) { status = c; return res; }, send() { return res; } };
    imageProxy({ query: {} }, res);
    assert.equal(status, 400);
  });
});
