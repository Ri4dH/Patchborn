import { expect, it } from "vitest";
import { parseLog } from "../src/routes/history.ts";

it("parses one-line git log output", () => {
  expect(parseLog("abc123 first commit\ndef456 second\n")).toEqual([
    { sha: "abc123", subject: "first commit" },
    { sha: "def456", subject: "second" },
  ]);
});
