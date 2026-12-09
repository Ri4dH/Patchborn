const { archive } = require("../src/routes/archives");

test("rejects the recorded command-substitution payload", async () => {
  const reply = { code: jest.fn().mockReturnThis(), send: jest.fn().mockReturnThis() };
  await archive({ body: { name: "q3`id`" } }, reply);
  expect(reply.code).toHaveBeenCalledWith(400);
});
