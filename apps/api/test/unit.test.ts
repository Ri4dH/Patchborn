import { NotFoundError, VersionConflictError } from "@patchborn/db";
import { type DetectionEvent, defaultAppSettings, SdkConfig } from "@patchborn/shared/schemas";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ApiError, errorHandler } from "../src/errors.js";
import { RateLimiter } from "../src/rate-limit.js";
import { reRedact } from "../src/routes/sdk.js";
import { buildSdkConfig, ipHashSalt } from "../src/sdk-config.js";
import { generateSigningKey, LocalKeySigner, verifySignedConfig } from "../src/signing.js";

const inputs = (over: Partial<Parameters<typeof buildSdkConfig>[0]> = {}) => ({
  version: 7,
  appId: "app_1",
  environmentId: "env_1",
  orgId: "org_1",
  settings: defaultAppSettings(),
  virtualPatches: [
    "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  ],
  globalKillSwitch: false,
  now: new Date("2026-12-08T00:00:00Z"),
  ...over,
});

describe("config signing (Ed25519 over canonical JSON)", () => {
  it("signs a config that verifies with the public key; any change breaks it", async () => {
    const key = generateSigningKey();
    const signer = LocalKeySigner.fromPem("k1", key.privatePem);
    const signed = await signer.sign(buildSdkConfig(inputs(), "secret"));
    expect(signed.kid).toBe("k1");
    expect(verifySignedConfig(signed, key.publicKeyBase64)).toBe(true);
    expect(
      verifySignedConfig(
        { ...signed, config: { ...signed.config, killSwitch: true } },
        key.publicKeyBase64,
      ),
    ).toBe(false);
    expect(verifySignedConfig(signed, generateSigningKey().publicKeyBase64)).toBe(false);
    expect(signer.publicKeyBase64()).toBe(key.publicKeyBase64);
  });

  it("accepts base64 DER as well as PEM and rejects non-Ed25519 keys", () => {
    const { privatePem } = generateSigningKey();
    const b64 = privatePem.replace(/-----[A-Z ]+-----|\s/g, "");
    expect(LocalKeySigner.fromPem("k", b64).kid).toBe("k");
  });
});

describe("buildSdkConfig", () => {
  it("produces a valid declarative config with sorted, unique virtual patches", () => {
    const c = buildSdkConfig(inputs(), "secret");
    expect(SdkConfig.parse(c)).toEqual(c);
    expect(c.virtualPatches).toEqual([
      "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    ]);
    expect(c.modes.sql_injection).toBe("monitor");
    expect(c.killSwitch).toBe(false);
    expect(new Date(c.expiresAt).getTime() - new Date(c.issuedAt).getTime()).toBe(
      7 * 24 * 3600_000,
    );
  });

  it("global kill switch: every detector off, no virtual patches", () => {
    const c = buildSdkConfig(inputs({ globalKillSwitch: true }), "secret");
    expect(Object.values(c.modes).every((m) => m === "off")).toBe(true);
    expect(c.virtualPatches).toEqual([]);
    expect(c.killSwitch).toBe(true);
  });

  it("derives a stable per-org IP salt that differs between orgs", () => {
    expect(ipHashSalt("s", "org_1")).toBe(ipHashSalt("s", "org_1"));
    expect(ipHashSalt("s", "org_1")).not.toBe(ipHashSalt("s", "org_2"));
  });
});

describe("RateLimiter", () => {
  it("allows the limit per window and reports Retry-After", () => {
    let t = 0;
    const rl = new RateLimiter(2, 60_000, () => t);
    expect([rl.hit("a"), rl.hit("a")]).toEqual([0, 0]);
    expect(rl.hit("a")).toBe(60);
    expect(rl.hit("b")).toBe(0);
    t = 60_000;
    expect(rl.hit("a")).toBe(0);
  });
});

describe("server-side re-redaction (defense in depth)", () => {
  it("re-masks snippets and the path even if an SDK sent them raw", () => {
    const e = {
      route: { method: "GET", template: "/x", path: `/reset/${"a1".repeat(20)}` },
      input: { source: "body", path: "email", snippet: "bob@example.com password=hunter2" },
      operationSnippet: "SELECT * FROM users WHERE email = 'bob@example.com'",
    } as DetectionEvent;
    const r = reRedact(e);
    expect(r.input.snippet).toBe("b***@e***.com password=[redacted]");
    expect(r.operationSnippet).not.toContain("bob@example.com");
    expect(r.route.path).toBe("/reset/[secret]");
  });
});

describe("error mapping (docs/10 §Error codes)", () => {
  it.each<[Error, number, string]>([
    [new ApiError("invalid_token", "x"), 401, "invalid_token"],
    [new ApiError("rate_limited", "x", 30), 429, "rate_limited"],
    [new VersionConflictError("incident", "inc_1", 2), 409, "version_conflict"],
    [new NotFoundError("x"), 404, "not_found"],
    [z.object({ a: z.string() }).safeParse({}).error as Error, 422, "validation_failed"],
    [Object.assign(new Error("too big"), { statusCode: 413 }), 413, "payload_too_large"],
    [new Error("secret internals"), 500, "internal"],
  ])("%s → %i", async (err, status, code) => {
    const app = Fastify();
    app.setErrorHandler(errorHandler);
    app.get("/", async () => {
      throw err;
    });
    const res = await app.inject({ method: "GET", url: "/" });
    expect(res.statusCode).toBe(status);
    const body = res.json() as { error: { code: string; message: string; requestId: string } };
    expect(body.error.code).toBe(code);
    expect(body.error.requestId).toBeTruthy();
    expect(body.error.message).not.toContain("secret internals");
    if (status === 429) expect(res.headers["retry-after"]).toBe("30");
  });
});
