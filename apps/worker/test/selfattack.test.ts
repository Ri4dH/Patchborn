import { describe, expect, it } from "vitest";
import { FORBIDDEN_IN_PAYLOADS, PAYLOADS } from "../src/selfattack/payloads.js";
import { buildPlan, COMMON_PARAMS } from "../src/selfattack/plan.js";
import { isInternalAddress, resolveTarget, UnsafeTargetError } from "../src/selfattack/target.js";

describe("self-attack payloads (docs/08 rule 6)", () => {
  it("cover every detector and contain nothing destructive", () => {
    expect(new Set(PAYLOADS.map((p) => p.detector))).toEqual(
      new Set(["sql_injection", "shell_injection", "path_traversal", "ssrf"]),
    );
    for (const p of PAYLOADS) expect(p.value, p.id).not.toMatch(FORBIDDEN_IN_PAYLOADS);
    expect("x'; DROP TABLE users;--").toMatch(FORBIDDEN_IN_PAYLOADS);
  });
});

describe("attack plan", () => {
  const routes = [
    { method: "GET", template: "/users/:id", paramNames: ["id"] },
    { method: "POST", template: "/convert", paramNames: [] },
    { method: "GET", template: "/health", paramNames: [] },
  ];
  it("GET only by default: path params first, then common query names", () => {
    const plan = buildPlan(routes, { allowMutatingMethods: false, maxRequests: 10_000 });
    expect(plan.every((e) => e.method === "GET")).toBe(true);
    expect(plan[0]).toMatchObject({
      route: "/users/:id",
      location: "path",
      param: "id",
      path: "/users/'%22",
    });
    expect(plan.filter((e) => e.location === "path")).toHaveLength(PAYLOADS.length);
    expect(plan.filter((e) => e.location === "query")).toHaveLength(
      2 * COMMON_PARAMS.length * PAYLOADS.length,
    );
    expect(plan.find((e) => e.location === "query")?.path).toMatch(/^\/health\?q=/);
  });
  it("mutating methods only after opt-in, with JSON bodies; capped", () => {
    const plan = buildPlan(routes, { allowMutatingMethods: true, maxRequests: 10_000 });
    expect(plan.find((e) => e.method === "POST")).toMatchObject({
      route: "/convert",
      location: "body",
      body: { q: "'\"" },
    });
    expect(buildPlan(routes, { allowMutatingMethods: true, maxRequests: 50 })).toHaveLength(50);
  });
});

describe("target safety (docs/09: no requests from our infrastructure to internal hosts)", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "169.254.169.254",
    "192.168.1.1",
    "::1",
    "fd00::1",
    "::ffff:127.0.0.1",
    "0.0.0.0",
    "not-an-ip",
  ])("%s is internal", (a) => {
    expect(isInternalAddress(a)).toBe(true);
  });
  it.each(["93.184.216.34", "2606:4700:4700::1111"])("%s is public", (a) => {
    expect(isInternalAddress(a)).toBe(false);
  });
  it("refuses internal targets unless explicitly allowed for local development", async () => {
    await expect(resolveTarget("http://127.0.0.1:3000/", false)).rejects.toBeInstanceOf(
      UnsafeTargetError,
    );
    await expect(resolveTarget("http://localhost:3000/", false)).rejects.toBeInstanceOf(
      UnsafeTargetError,
    );
    await expect(resolveTarget("ftp://example.test/", false)).rejects.toBeInstanceOf(
      UnsafeTargetError,
    );
    expect((await resolveTarget("http://127.0.0.1:3000/", true)).address).toBe("127.0.0.1");
  });
});
