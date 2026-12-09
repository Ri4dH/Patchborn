const express = require("express");
const { renderPage } = require("./routes/pages");

const app = express();
app.get("/pages/:name", renderPage);
app.listen(Number(process.env.PORT ?? 3000));
