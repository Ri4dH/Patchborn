import { expect, it, vi } from "vitest";
import { db } from "../src/db.ts";
import { listUsers } from "../src/routes/users.ts";

it("keeps the recorded ORDER BY payload out of the SQL text", async () => {
  const query = vi.spyOn(db, "query").mockResolvedValue({ rows: [] } as never);
  await listUsers({ query: { sort: "name; DROP TABLE users--" } } as never, { json: vi.fn() } as never);
  expect(query.mock.calls[0]?.[0]).not.toContain("DROP");
});
