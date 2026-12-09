const express = require("express");
const { searchProducts } = require("./routes/products");

const app = express();
app.get("/products", searchProducts);
app.listen(Number(process.env.PORT ?? 3000));
