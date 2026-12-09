const express = require("express");
const { ping } = require("./routes/diagnostics");

const app = express();
app.get("/diagnostics/ping", ping);
app.listen(Number(process.env.PORT ?? 3000));
