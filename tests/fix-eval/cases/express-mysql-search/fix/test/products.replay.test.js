const { db } = require("../src/db");
const { searchProducts } = require("../src/routes/products");

it("passes the recorded payload as a bound parameter", async () => {
  db.query = jest.fn().mockResolvedValue([[], []]);
  await searchProducts({ query: { q: "' OR 1=1 -- " } }, { json: jest.fn() });
  const [sql, params] = db.query.mock.calls[0];
  expect(sql).not.toContain("OR 1=1");
  expect(params).toEqual(["%' OR 1=1 -- %"]);
});
