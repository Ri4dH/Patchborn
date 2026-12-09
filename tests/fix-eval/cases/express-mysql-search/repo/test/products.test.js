const { db } = require("../src/db");
const { searchProducts } = require("../src/routes/products");

describe("GET /products", () => {
  it("returns matching products", async () => {
    db.query = jest.fn().mockResolvedValue([[{ id: 1, name: "lamp" }], []]);
    const res = { json: jest.fn() };
    await searchProducts({ query: { q: "lamp" } }, res);
    expect(res.json).toHaveBeenCalledWith([{ id: 1, name: "lamp" }]);
    expect(JSON.stringify(db.query.mock.calls[0])).toContain("lamp");
  });
});
