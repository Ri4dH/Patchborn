const { renderPage } = require("../src/routes/pages");

test("rejects the recorded traversal payload", () => {
  const res = { send: jest.fn(), status: jest.fn().mockReturnThis() };
  renderPage({ params: { name: "../../../../proc/self/environ\u0000" } }, res);
  expect(res.status).toHaveBeenCalledWith(400);
});
