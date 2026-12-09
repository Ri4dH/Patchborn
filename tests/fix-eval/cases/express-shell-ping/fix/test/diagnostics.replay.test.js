const { ping } = require("../src/routes/diagnostics");

test("rejects the recorded command-chaining payload", () => {
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  ping({ query: { host: "127.0.0.1 && id" } }, res);
  expect(res.status).toHaveBeenCalledWith(400);
});
