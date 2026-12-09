const https = require("https");

const IMAGE_HOSTS = new Set((process.env.IMAGE_HOSTS ?? "images.example-cdn.com").split(",").map((h) => h.trim()));

function imageProxy(req, res) {
  const src = req.query.src;
  if (!src) return res.status(400).send("src required");
  let url;
  try {
    url = new URL(String(src));
  } catch {
    return res.status(400).send("invalid src");
  }
  if (url.protocol !== "https:" || !IMAGE_HOSTS.has(url.hostname)) return res.status(400).send("host not allowed");
  https
    .get(url, (upstream) => {
      const chunks = [];
      upstream.on("data", (c) => chunks.push(c));
      upstream.on("end", () => res.status(upstream.statusCode).type("image/*").send(Buffer.concat(chunks)));
    })
    .on("error", () => res.status(502).end());
}

module.exports = { imageProxy };
