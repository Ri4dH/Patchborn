import { readFile } from "node:fs/promises";
import path from "node:path";

const uploadDir = () => process.env.UPLOAD_DIR ?? path.resolve("uploads");

export async function download(req, res) {
  const name = String(req.query.name ?? "");
  try {
    const data = await readFile(path.join(uploadDir(), name), "utf8");
    res.type("text/plain").send(data);
  } catch {
    res.status(404).send("not found");
  }
}
