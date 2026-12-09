import { describe, expect, it } from "vitest";
import { API_CSP, buildCsp, newNonce } from "../lib/csp";

describe("CSP (M5.6, docs/09)", () => {
  it("page scripts need the nonce: no unsafe-inline, frames denied", () => {
    const csp = buildCsp("abc123==", false);
    expect(csp).toContain("script-src 'self' 'nonce-abc123==' 'strict-dynamic'");
    expect(csp).not.toContain("unsafe-inline");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(buildCsp("n", true)).toContain("'unsafe-eval'"); // React dev tooling only
    expect(API_CSP).toContain("default-src 'none'");
  });

  it("nonces are random and 128 bits", () => {
    const a = newNonce();
    expect(atob(a)).toHaveLength(16);
    expect(newNonce()).not.toBe(a);
  });
});
