import { execSync } from "node:child_process";

export async function POST(request: Request) {
  const { file } = (await request.json()) as { file?: string };
  if (!file) return Response.json({ error: "file required" }, { status: 400 });
  try {
    execSync(`ffmpeg -y -i uploads/${file} -frames:v 1 thumbs/${file}.png`, { stdio: "ignore" });
    return Response.json({ ok: true });
  } catch {
    return Response.json({ error: "ffmpeg failed" }, { status: 500 });
  }
}
