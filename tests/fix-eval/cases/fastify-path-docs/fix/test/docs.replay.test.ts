import { expect, it, vi } from "vitest";
import { showDoc } from "../src/routes/docs.ts";

it("rejects the recorded traversal payload", async () => {
  const reply = { code: vi.fn().mockReturnThis(), send: vi.fn().mockReturnThis() };
  await showDoc({ params: { page: "../../../etc/passwd" } } as never, reply as never);
  expect(reply.code).toHaveBeenCalledWith(400);
});
