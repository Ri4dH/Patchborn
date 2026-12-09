const { execFile } = require("child_process");
const net = require("net");

const HOSTNAME = /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;

function ping(req, res) {
  const host = req.query.host;
  if (!host) return res.status(400).json({ error: "host required" });
  if (typeof host !== "string" || !(net.isIP(host) || HOSTNAME.test(host))) {
    return res.status(400).json({ error: "invalid host" });
  }
  execFile("ping", ["-c", "1", "--", host], (err, stdout) => {
    if (err) return res.status(502).json({ reachable: false });
    res.json({ reachable: true, output: stdout });
  });
}

module.exports = { ping };
