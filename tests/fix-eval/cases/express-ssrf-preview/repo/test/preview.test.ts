import { expect, it, vi } from "vitest";
import { linkPreview } from "../src/routes/preview.ts";

it("requires a url", async () => {
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
  await linkPreview({ body: {} } as never, res as never);
  expect(res.status).toHaveBeenCalledWith(400);
});
