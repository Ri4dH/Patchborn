import { expect, it, vi } from "vitest";
import { GET } from "../app/api/posts/route.ts";
import { db } from "../lib/db.ts";

it("lists posts for a tag", async () => {
  const query = vi.spyOn(db, "query").mockResolvedValue({ rows: [{ id: 1, title: "hi" }] } as never);
  const res = await GET(new Request("http://localhost/api/posts?tag=release"));
  expect(await res.json()).toEqual([{ id: 1, title: "hi" }]);
  expect(JSON.stringify(query.mock.calls[0])).toContain("release");
});
