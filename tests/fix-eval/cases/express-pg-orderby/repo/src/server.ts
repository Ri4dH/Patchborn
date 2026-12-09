import express from "express";
import { listUsers } from "./routes/users.ts";

const app = express();
app.get("/users", listUsers);
app.listen(Number(process.env.PORT ?? 3000));
