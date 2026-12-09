import { readFile } from "node:fs/promises";
import path from "node:path";

const avatarDir = () => process.env.AVATAR_DIR ?? path.resolve("public/avatars");
const USER_ID = /^[A-Za-z0-9_-]{1,64}$/;

export async function GET(request: Request) {
  const user = new URL(request.url).searchParams.get("user") ?? "default";
  if (!USER_ID.test(user)) return new Response("invalid user", { status: 400 });
  try {
    const bytes = await readFile(path.join(avatarDir(), `${user}.png`));
    return new Response(bytes, { headers: { "content-type": "image/png" } });
  } catch {
    return new Response("not found", { status: 404 });
  }
}
