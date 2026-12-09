import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { fileHistory } from "../src/routes/history.ts";

it("treats the recorded payload as a file name, not shell syntax", async () => {
  const marker = join(mkdtempSync(join(tmpdir(), "replay-")), "pwned");
  await fileHistory({ query: { file: `README.md; touch ${marker}` } } as never).catch(() => {});
  expect(existsSync(marker)).toBe(false);
});
