import { readFile } from "node:fs/promises";
import path from "node:path";

const avatarDir = () => process.env.AVATAR_DIR ?? path.resolve("public/avatars");

export async function GET(request: Request) {
  const user = new URL(request.url).searchParams.get("user") ?? "default";
  try {
    const bytes = await readFile(path.join(avatarDir(), `${user}.png`));
    return new Response(bytes, { headers: { "content-type": "image/png" } });
  } catch {
    return new Response("not found", { status: 404 });
  }
}
