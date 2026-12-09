import { guard, pool } from "../_lib.js";

export const dynamic = "force-dynamic";
export function GET(request) {
  const sort = new URL(request.url).searchParams.get("sort");
  return guard(async () =>
    Response.json((await pool.query(`SELECT name FROM users ORDER BY ${sort}`)).rows),
  );
}
