import { db } from "../../../lib/db.ts";

export async function GET(request: Request) {
  const tag = new URL(request.url).searchParams.get("tag") ?? "news";
  const { rows } = await db.query(`SELECT id, title FROM posts WHERE tag = '${tag}' ORDER BY id DESC`);
  return Response.json(rows);
}
