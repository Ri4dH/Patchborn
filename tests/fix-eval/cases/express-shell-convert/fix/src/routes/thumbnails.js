const { execFile } = require("node:child_process");

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/;

function run(file, args) {
  return new Promise((resolve, reject) => {
    execFile(file, args, (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });
}

async function createThumbnail(req, res) {
  const name = String(req.body?.name ?? "");
  if (!name) return res.status(400).json({ error: "name required" });
  if (!SAFE_NAME.test(name)) return res.status(400).json({ error: "invalid name" });
  try {
    await run("convert", [`uploads/${name}`, "-resize", "200x200", `thumbs/${name}`]);
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: "conversion failed" });
  }
}

module.exports = { createThumbnail };
