import Fastify from "fastify";
import { login } from "./routes/login.ts";

const app = Fastify();
app.post("/login", login);
await app.listen({ port: Number(process.env.PORT ?? 3000) });
