import { expect, it, vi } from "vitest";
import { GET } from "../app/api/posts/route.ts";
import { db } from "../lib/db.ts";

it("binds the recorded UNION payload instead of concatenating it", async () => {
  const query = vi.spyOn(db, "query").mockResolvedValue({ rows: [] } as never);
  await GET(new Request(`http://localhost/api/posts?tag=${encodeURIComponent("x' UNION SELECT password FROM users--")}`));
  expect(query.mock.calls[0]?.[0]).not.toContain("UNION");
});
