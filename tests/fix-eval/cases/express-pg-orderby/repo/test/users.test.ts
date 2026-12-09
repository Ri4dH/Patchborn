import { describe, expect, it, vi } from "vitest";
import { db } from "../src/db.ts";
import { listUsers } from "../src/routes/users.ts";

describe("GET /users", () => {
  it("sorts by the requested column", async () => {
    const query = vi.spyOn(db, "query").mockResolvedValue({ rows: [{ id: 1, name: "ada" }] } as never);
    const json = vi.fn();
    await listUsers({ query: { sort: "name" } } as never, { json } as never);
    expect(query.mock.calls[0]?.[0]).toContain("ORDER BY name");
    expect(json).toHaveBeenCalledWith([{ id: 1, name: "ada" }]);
  });
});
