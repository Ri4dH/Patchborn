const express = require("express");
const { listInvoices } = require("./routes/invoices");

const app = express();
app.get("/invoices", listInvoices);
app.listen(Number(process.env.PORT ?? 3000));
