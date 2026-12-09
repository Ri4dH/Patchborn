import type { FastifyReply, FastifyRequest } from "fastify";
import { db } from "../db.ts";

export async function findAccount(email: string) {
  const { rows } = await db.query("SELECT id, password_hash FROM accounts WHERE email = $1", [email]);
  return rows[0] ?? null;
}

export async function login(request: FastifyRequest<{ Body: { email?: string } }>, reply: FastifyReply) {
  const email = String(request.body?.email ?? "");
  if (!email) return reply.code(400).send({ error: "email required" });
  const account = await findAccount(email);
  if (!account) return reply.code(401).send({ error: "unknown account" });
  return { id: account.id };
}
