import { expect, it, vi } from "vitest";
import { linkPreview } from "../src/routes/preview.ts";

it("refuses the recorded cloud-metadata URL", async () => {
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
  await linkPreview({ body: { url: "http://169.254.169.254/latest/meta-data/iam/security-credentials/" } } as never, res as never);
  expect(res.status).toHaveBeenCalledWith(400);
});
