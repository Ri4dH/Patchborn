import { expect, it, vi } from "vitest";
import { downloadReport } from "../src/routes/reports.ts";

it("rejects the recorded traversal payload", async () => {
  const res = { type: vi.fn().mockReturnThis(), send: vi.fn(), status: vi.fn().mockReturnThis() };
  await downloadReport({ params: { id: "../../config/secrets" } } as never, res as never);
  expect(res.status).toHaveBeenCalledWith(400);
});
