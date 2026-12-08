import { createHmac, timingSafeEqual } from "node:crypto";

/** HMAC-signed, expiring state for OAuth-style round trips (GitHub App install). */
export function signState(
  secret: string,
  data: Record<string, unknown>,
  ttlMs: number,
  now = Date.now(),
): string {
  const payload = Buffer.from(JSON.stringify({ ...data, exp: now + ttlMs })).toString("base64url");
  const sig = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

/** Verifies and decodes a state; null when tampered or expired. */
export function verifyState(
  secret: string,
  state: string,
  now = Date.now(),
): Record<string, unknown> | null {
  const [payload, sig] = state.split(".");
  if (!payload || !sig) return null;
  const expected = Buffer.from(createHmac("sha256", secret).update(payload).digest("base64url"));
  const got = Buffer.from(sig);
  if (got.length !== expected.length || !timingSafeEqual(got, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<
      string,
      unknown
    >;
    return typeof data.exp === "number" && data.exp > now ? data : null;
  } catch {
    return null;
  }
}
