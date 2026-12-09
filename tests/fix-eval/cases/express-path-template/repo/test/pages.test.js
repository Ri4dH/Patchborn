const { renderPage } = require("../src/routes/pages");

test("renders the home template", () => {
  const res = { send: jest.fn(), status: jest.fn().mockReturnThis() };
  renderPage({ params: { name: "home" } }, res);
  expect(res.send).toHaveBeenCalledWith("<h1>Welcome</h1>\n");
});
