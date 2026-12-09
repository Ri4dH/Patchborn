const { exec } = require("node:child_process");

function run(cmd) {
  return new Promise((resolve, reject) => {
    exec(cmd, (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });
}

async function createThumbnail(req, res) {
  const name = String(req.body?.name ?? "");
  if (!name) return res.status(400).json({ error: "name required" });
  try {
    await run(`convert uploads/${name} -resize 200x200 thumbs/${name}`);
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: "conversion failed" });
  }
}

module.exports = { createThumbnail };
