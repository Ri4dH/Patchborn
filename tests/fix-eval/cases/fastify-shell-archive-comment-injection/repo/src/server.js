const Fastify = require("fastify");
const { archive } = require("./routes/archives");

const app = Fastify();
app.post("/archives", archive);
app.listen({ port: Number(process.env.PORT ?? 3000) });
