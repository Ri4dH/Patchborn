import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

/**
 * Slack request signature (`X-Slack-Signature: v0=<hex>` over `v0:<timestamp>:<raw body>`
 * with the signing secret), with a 5-minute replay window (docs/09 T11).
 */
export function verifySlackSignature(
  raw: Buffer | string,
  timestamp: string | undefined,
  signature: string | undefined,
  secret: string,
  nowSec: number,
): boolean {
  const ts = Number(timestamp);
  if (!Number.isInteger(ts) || Math.abs(nowSec - ts) > 300) return false;
  if (!signature || !/^v0=[0-9a-f]{64}$/.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(`v0:${ts}:`).update(raw).digest();
  return timingSafeEqual(Buffer.from(signature.slice(3), "hex"), expected);
}

/** Test helper: a valid signature for `raw` at `ts`. */
export function signSlackRequest(raw: string, secret: string, ts: number): string {
  return `v0=${createHmac("sha256", secret).update(`v0:${ts}:${raw}`).digest("hex")}`;
}

/**
 * Bot tokens are stored encrypted (AES-256-GCM, key from SLACK_TOKEN_KEY, 32 bytes base64):
 * a database read alone does not give Slack access (docs/09 §Secrets).
 */
export function encryptSecret(plain: string, keyBase64: string): string {
  const key = Buffer.from(keyBase64, "base64");
  if (key.length !== 32) throw new Error("SLACK_TOKEN_KEY must be 32 bytes (base64)");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [
    "v1",
    iv.toString("base64"),
    c.getAuthTag().toString("base64"),
    enc.toString("base64"),
  ].join(".");
}

export function decryptSecret(sealed: string, keyBase64: string): string {
  const [v, iv, tag, enc] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || !enc) throw new Error("unknown secret format");
  const d = createDecipheriv(
    "aes-256-gcm",
    Buffer.from(keyBase64, "base64"),
    Buffer.from(iv, "base64"),
  );
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(enc, "base64")), d.final()]).toString("utf8");
}
