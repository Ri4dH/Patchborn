import { expect, it } from "vitest";
import { GET } from "../app/api/og/route.ts";

it("requires a url", async () => {
  const res = await GET(new Request("http://localhost/api/og"));
  expect(res.status).toBe(400);
});
