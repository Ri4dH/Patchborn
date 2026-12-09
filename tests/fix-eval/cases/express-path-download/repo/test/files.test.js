import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { download } from "../src/routes/files.js";

function res() {
  const r = { statusCode: 200, body: undefined, type() { return r; }, status(c) { r.statusCode = c; return r; }, send(b) { r.body = b; return r; } };
  return r;
}

describe("GET /download", () => {
  it("serves an uploaded file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "uploads-"));
    writeFileSync(join(dir, "hello.txt"), "hi there");
    process.env.UPLOAD_DIR = dir;
    const r = res();
    await download({ query: { name: "hello.txt" } }, r);
    assert.equal(r.body, "hi there");
  });
});
