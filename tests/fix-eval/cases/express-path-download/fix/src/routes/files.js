import { readFile } from "node:fs/promises";
import path from "node:path";

const uploadDir = () => process.env.UPLOAD_DIR ?? path.resolve("uploads");

export async function download(req, res) {
  const name = String(req.query.name ?? "");
  const base = path.resolve(uploadDir());
  const target = path.resolve(base, name);
  if (name.includes("\0") || path.isAbsolute(name) || !target.startsWith(base + path.sep)) {
    return res.status(400).send("invalid name");
  }
  try {
    const data = await readFile(target, "utf8");
    res.type("text/plain").send(data);
  } catch {
    res.status(404).send("not found");
  }
}
