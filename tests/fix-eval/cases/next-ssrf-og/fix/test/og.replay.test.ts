import { expect, it } from "vitest";
import { GET } from "../app/api/og/route.ts";

it("refuses the recorded internal URL", async () => {
  const res = await GET(new Request(`http://localhost/api/og?url=${encodeURIComponent("http://localhost:9000/admin")}`));
  expect(res.status).toBe(400);
});
