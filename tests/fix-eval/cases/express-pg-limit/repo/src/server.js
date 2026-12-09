import express from "express";
import { listOrders } from "./routes/orders.js";

const app = express();
app.get("/orders", listOrders);
app.listen(Number(process.env.PORT ?? 3000));
