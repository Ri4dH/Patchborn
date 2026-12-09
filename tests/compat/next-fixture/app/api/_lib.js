import { isPatchbornBlockedError } from "@patchborn/node";
import mysql from "mysql2/promise";
import pg from "pg";

export const pool = new pg.Pool({ connectionString: process.env.PG_URL, max: 2 });
export const my = mysql.createPool({ uri: process.env.MYSQL_URL, connectionLimit: 2 });

/** Blocked calls answer 403, like an app using the SDK's error helper would. */
export async function guard(fn) {
  try {
    return await fn();
  } catch (err) {
    if (isPatchbornBlockedError(err)) return new Response("blocked", { status: 403 });
    return new Response(String(err?.message ?? err), { status: 500 });
  }
}
