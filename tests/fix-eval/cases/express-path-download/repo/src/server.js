import express from "express";
import { download } from "./routes/files.js";

const app = express();
app.get("/download", download);
app.listen(Number(process.env.PORT ?? 3000));
