const express = require("express");
const { imageProxy } = require("./routes/images");

const app = express();
app.get("/img", imageProxy);
app.listen(Number(process.env.PORT ?? 3000));
