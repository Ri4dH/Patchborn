const fs = require("fs");

const TEMPLATES = __dirname + "/../../templates/";

function renderPage(req, res) {
  try {
    const html = fs.readFileSync(TEMPLATES + req.params.name + ".html", "utf8");
    res.send(html);
  } catch {
    res.status(404).send("not found");
  }
}

module.exports = { renderPage };
