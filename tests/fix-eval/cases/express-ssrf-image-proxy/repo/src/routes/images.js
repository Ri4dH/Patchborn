const http = require("http");
const https = require("https");

function imageProxy(req, res) {
  const src = req.query.src;
  if (!src) return res.status(400).send("src required");
  const client = String(src).startsWith("https:") ? https : http;
  client
    .get(src, (upstream) => {
      const chunks = [];
      upstream.on("data", (c) => chunks.push(c));
      upstream.on("end", () => res.status(upstream.statusCode).type("image/*").send(Buffer.concat(chunks)));
    })
    .on("error", () => res.status(502).end());
}

module.exports = { imageProxy };
