import { describe, expect, it } from "vitest";
import { computeFingerprint, routeKey } from "../src/fingerprint.js";

const base = {
  detector: "sql_injection",
  sink: "pg.Client.query",
  appFrameFile: "src/routes/users.ts",
  appFrameFunction: "getUsers",
  routeTemplate: "GET /api/users",
} as const;

describe("computeFingerprint", () => {
  it("matches the golden vector (sha256 computed independently with shasum)", () => {
    expect(computeFingerprint(base)).toBe("ce9cff09f408285ea5bc86bc8e232f1c");
  });

  it("uses '-' for missing frame and route parts", () => {
    expect(
      computeFingerprint({
        detector: "ssrf",
        sink: "fetch",
        appFrameFile: null,
        appFrameFunction: null,
        routeTemplate: null,
      }),
    ).toBe("3f94170ffa41c9d67ef80e96e2b02192");
  });

  it("treats undefined like null", () => {
    const withUndefined = computeFingerprint({
      detector: "ssrf",
      sink: "fetch",
      appFrameFile: undefined,
      appFrameFunction: undefined,
      routeTemplate: undefined,
    });
    expect(withUndefined).toBe("3f94170ffa41c9d67ef80e96e2b02192");
  });

  it("is a 32-char lowercase hex string and deterministic", () => {
    const a = computeFingerprint(base);
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(computeFingerprint({ ...base })).toBe(a);
  });

  it.each([
    ["detector", { detector: "shell_injection" }],
    ["sink", { sink: "mysql2.Connection.query" }],
    ["file", { appFrameFile: "src/routes/admin.ts" }],
    ["function", { appFrameFunction: "listUsers" }],
    ["route", { routeTemplate: "POST /api/users" }],
  ] as const)("changes when the %s changes", (_name, change) => {
    expect(computeFingerprint({ ...base, ...change })).not.toBe(computeFingerprint(base));
  });
});

describe("routeKey", () => {
  it("joins method and template", () => {
    expect(routeKey("get", "/api/users/:id")).toBe("GET /api/users/:id");
  });

  it("returns null when the template is unknown", () => {
    expect(routeKey("GET", null)).toBeNull();
  });
});
