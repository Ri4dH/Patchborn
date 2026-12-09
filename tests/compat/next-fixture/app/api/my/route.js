import { guard, my } from "../_lib.js";

export const dynamic = "force-dynamic";
export function GET(request) {
  const id = new URL(request.url).searchParams.get("id");
  return guard(async () =>
    Response.json((await my.query(`SELECT id, name FROM products WHERE id = ${id}`))[0]),
  );
}
