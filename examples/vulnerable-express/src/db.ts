import mysql from "mysql2/promise";
import pg from "pg";
import { config } from "./config.js";

export const pgPool = new pg.Pool({ connectionString: config.pgUrl, max: 5 });
export const mysqlPool = mysql.createPool({ uri: config.mysqlUrl, connectionLimit: 5 });

export async function closeDatabases(): Promise<void> {
  await Promise.allSettled([pgPool.end(), mysqlPool.end()]);
}
