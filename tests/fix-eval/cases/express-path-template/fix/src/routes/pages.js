const fs = require("fs");
const path = require("path");

const TEMPLATES = path.resolve(__dirname, "../../templates");
const TEMPLATE_NAME = /^[A-Za-z0-9_-]{1,64}$/;

function renderPage(req, res) {
  const name = String(req.params.name ?? "");
  if (!TEMPLATE_NAME.test(name)) return res.status(400).send("invalid page");
  try {
    const html = fs.readFileSync(path.join(TEMPLATES, `${name}.html`), "utf8");
    res.send(html);
  } catch {
    res.status(404).send("not found");
  }
}

module.exports = { renderPage };
