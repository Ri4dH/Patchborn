import Fastify from "fastify";
import { fileHistory } from "./routes/history.ts";

const app = Fastify();
app.get("/history", fileHistory);
await app.listen({ port: Number(process.env.PORT ?? 3000) });
