import { execFileSync } from "node:child_process";

const SAFE_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/;

export async function POST(request: Request) {
  const { file } = (await request.json()) as { file?: string };
  if (!file) return Response.json({ error: "file required" }, { status: 400 });
  if (!SAFE_FILE.test(file)) return Response.json({ error: "invalid file" }, { status: 400 });
  try {
    execFileSync("ffmpeg", ["-y", "-i", `uploads/${file}`, "-frames:v", "1", `thumbs/${file}.png`], { stdio: "ignore" });
    return Response.json({ ok: true });
  } catch {
    return Response.json({ error: "ffmpeg failed" }, { status: 500 });
  }
}
