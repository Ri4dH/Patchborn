import express from "express";
import { linkPreview } from "./routes/preview.ts";

const app = express();
app.use(express.json());
app.post("/preview", linkPreview);
app.listen(Number(process.env.PORT ?? 3000));
