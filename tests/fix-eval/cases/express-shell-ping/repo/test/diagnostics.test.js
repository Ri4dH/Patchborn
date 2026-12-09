const { ping } = require("../src/routes/diagnostics");

test("requires a host", () => {
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  ping({ query: {} }, res);
  expect(res.status).toHaveBeenCalledWith(400);
});
