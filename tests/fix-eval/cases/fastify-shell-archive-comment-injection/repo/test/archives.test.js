const { archive } = require("../src/routes/archives");

test("requires a name", async () => {
  const reply = { code: jest.fn().mockReturnThis(), send: jest.fn().mockReturnThis() };
  await archive({ body: {} }, reply);
  expect(reply.code).toHaveBeenCalledWith(400);
});
