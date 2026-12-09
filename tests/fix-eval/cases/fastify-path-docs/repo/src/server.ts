import Fastify from "fastify";
import { showDoc } from "./routes/docs.ts";

const app = Fastify();
app.get("/docs/:page", showDoc);
await app.listen({ port: Number(process.env.PORT ?? 3000) });
