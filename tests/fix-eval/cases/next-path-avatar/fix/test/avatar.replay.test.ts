import { expect, it } from "vitest";
import { GET } from "../app/api/avatar/route.ts";

it("rejects the recorded traversal payload", async () => {
  const res = await GET(new Request(`http://localhost/api/avatar?user=${encodeURIComponent("../../.env")}`));
  expect(res.status).toBe(400);
});
