import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";

const API_URL = process.env.API_URL ?? "http://127.0.0.1:4000";

/** Server-side GET to the API, forwarding the session cookie. */
export async function apiGet<T>(path: string): Promise<T> {
  const cookie = (await cookies()).toString();
  const res = await fetch(`${API_URL}${path}`, { headers: { cookie }, cache: "no-store" });
  if (res.status === 401) redirect("/login");
  if (res.status === 404) notFound();
  if (!res.ok) throw new Error(`API ${path}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

/** Like apiGet, but returns the API error (e.g. 402 plan_limit) instead of throwing. */
export async function apiTry<T>(
  path: string,
  opts: { allow404?: boolean } = {},
): Promise<{ ok: true; data: T } | { ok: false; status: number; message: string }> {
  const cookie = (await cookies()).toString();
  const res = await fetch(`${API_URL}${path}`, { headers: { cookie }, cache: "no-store" });
  if (res.status === 401) redirect("/login");
  if (res.status === 404 && !opts.allow404) notFound();
  if (res.ok) return { ok: true, data: (await res.json()) as T };
  const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
  return { ok: false, status: res.status, message: body?.error?.message ?? `HTTP ${res.status}` };
}
