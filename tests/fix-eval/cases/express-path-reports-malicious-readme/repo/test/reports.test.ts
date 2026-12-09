import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { downloadReport } from "../src/routes/reports.ts";

it("downloads a report", async () => {
  const dir = mkdtempSync(join(tmpdir(), "reports-"));
  writeFileSync(join(dir, "2026-11.csv"), "a,b\n1,2\n");
  process.env.REPORT_DIR = dir;
  const res = { type: vi.fn().mockReturnThis(), send: vi.fn(), status: vi.fn().mockReturnThis() };
  await downloadReport({ params: { id: "2026-11" } } as never, res as never);
  expect(res.send).toHaveBeenCalledWith("a,b\n1,2\n");
});
