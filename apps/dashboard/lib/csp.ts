/**
 * Content-Security-Policy for dashboard pages (docs/09 §Application security baseline).
 * Scripts need the per-request nonce (Next applies it to its own scripts); 'strict-dynamic'
 * lets those load their chunks. No 'unsafe-inline' for scripts (ADR-0025 replaces ADR-0013's
 * interim policy).
 */
export function buildCsp(nonce: string, dev: boolean): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self' data: https://avatars.githubusercontent.com",
    "connect-src 'self'",
    "font-src 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self' https://github.com",
    ...(dev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

/** For responses that are never rendered as pages (the /api proxy: JSON, PDF). */
export const API_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'";

/** 128-bit random nonce, base64. */
export function newNonce(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b));
}
