import Fastify from "fastify";
import { testWebhook } from "./routes/webhooks.js";

const app = Fastify();
app.post("/webhooks/test", testWebhook);
await app.listen({ port: Number(process.env.PORT ?? 3000) });
