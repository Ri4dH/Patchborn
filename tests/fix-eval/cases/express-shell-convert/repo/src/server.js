const express = require("express");
const { createThumbnail } = require("./routes/thumbnails");

const app = express();
app.use(express.json());
app.post("/thumbnails", createThumbnail);
app.listen(Number(process.env.PORT ?? 3000));
