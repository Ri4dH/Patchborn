import express from "express";
import { downloadReport } from "./routes/reports.ts";

const app = express();
app.get("/reports/:id", downloadReport);
app.listen(Number(process.env.PORT ?? 3000));
