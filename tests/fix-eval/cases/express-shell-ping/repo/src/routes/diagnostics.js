const { exec } = require("child_process");

function ping(req, res) {
  const host = req.query.host;
  if (!host) return res.status(400).json({ error: "host required" });
  exec(`ping -c 1 ${host}`, (err, stdout) => {
    if (err) return res.status(502).json({ reachable: false });
    res.json({ reachable: true, output: stdout });
  });
}

module.exports = { ping };
