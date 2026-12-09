import { describe, expect, it } from "vitest";
import {
  ApiErrorBody,
  DetectionEvent,
  DomainEvent,
  EventBatch,
  EventBatchEnvelope,
  FixReport,
  HeartbeatRequest,
  SdkConfig,
  SdkEvent,
  SignedSdkConfig,
  VerifyResult,
} from "../src/schemas/index.js";
import { detectionEvent, fixReport, heartbeat, modes, sdkConfig } from "./fixtures.js";

describe("SDK → cloud wire schemas", () => {
  it("accepts a valid DetectionEvent and HeartbeatRequest", () => {
    expect(DetectionEvent.parse(detectionEvent)).toEqual(detectionEvent);
    expect(HeartbeatRequest.parse(heartbeat)).toEqual(heartbeat);
  });

  it("strips unknown fields so newer SDKs stay compatible", () => {
    const parsed = DetectionEvent.parse({ ...detectionEvent, futureField: 1 });
    expect(parsed).not.toHaveProperty("futureField");
  });

  it.each([
    ["unknown detector", { detector: "xss" }],
    ["unknown reason", { reason: "NOPE" }],
    ["snippet over 256 chars", { input: { ...detectionEvent.input, snippet: "a".repeat(257) } }],
    ["operation snippet over 160 chars", { operationSnippet: "a".repeat(161) }],
    [
      "route path over 200 chars",
      { route: { ...detectionEvent.route, path: `/${"a".repeat(200)}` } },
    ],
    [
      "more than 10 app frames",
      { appFrames: Array.from({ length: 11 }, () => detectionEvent.appFrame) },
    ],
    ["bad fingerprint", { fingerprint: "xyz" }],
    ["bad timestamp", { at: "yesterday" }],
    ["bad git sha", { gitSha: "not-a-sha" }],
  ])("rejects a DetectionEvent with %s", (_name, change) => {
    expect(DetectionEvent.safeParse({ ...detectionEvent, ...change }).success).toBe(false);
  });

  it("settings refuse block for monitor-only detectors (M6.4)", async () => {
    const { AppSettingsPatch } = await import("../src/schemas/settings.js");
    expect(
      AppSettingsPatch.safeParse({ modes: { ...modes, prompt_injection: "block" } }).success,
    ).toBe(false);
    expect(
      AppSettingsPatch.safeParse({ modes: { ...modes, prompt_injection: "off" } }).success,
    ).toBe(true);
  });

  it("mode records default missing detectors to monitor and reject unknown ones (M6.3)", () => {
    const { ssrf: _omit, ...partial } = heartbeat.mode;
    const parsed = HeartbeatRequest.parse({ ...heartbeat, mode: partial });
    expect(parsed.mode.ssrf).toBe("monitor");
    expect(
      HeartbeatRequest.safeParse({ ...heartbeat, mode: { ...heartbeat.mode, xss: "block" } })
        .success,
    ).toBe(false);
    expect(
      HeartbeatRequest.safeParse({ ...heartbeat, mode: { ...heartbeat.mode, ssrf: "panic" } })
        .success,
    ).toBe(false);
  });

  it("limits heartbeat route observations to 200", () => {
    const routes = Array.from({ length: 201 }, () => heartbeat.routes[0]);
    expect(HeartbeatRequest.safeParse({ ...heartbeat, routes }).success).toBe(false);
  });

  it("discriminates SdkEvent by type", () => {
    const probe = {
      type: "probe_seen",
      id: "p1",
      at: "2026-12-08T10:00:00Z",
      runId: "run1",
      nonce: "n1",
    };
    expect(SdkEvent.parse(probe)).toEqual(probe);
    expect(SdkEvent.safeParse({ ...probe, type: "other" }).success).toBe(false);
  });

  it("caps EventBatch at 500 events and validates the envelope separately", () => {
    const batch = { instanceId: "i1", sentAt: "2026-12-08T10:00:00Z", events: [detectionEvent] };
    expect(EventBatch.parse(batch)).toEqual(batch);
    const big = { ...batch, events: Array.from({ length: 501 }, () => detectionEvent) };
    expect(EventBatch.safeParse(big).success).toBe(false);
    expect(EventBatchEnvelope.safeParse(big).success).toBe(false);
    const mixed = { ...batch, events: [detectionEvent, { type: "garbage" }] };
    expect(EventBatch.safeParse(mixed).success).toBe(false);
    expect(EventBatchEnvelope.safeParse(mixed).success).toBe(true);
  });
});

describe("cloud → SDK config schemas", () => {
  it("accepts a valid signed config", () => {
    const signed = { config: sdkConfig, kid: "k1", signature: "c2lnbmF0dXJl" };
    expect(SignedSdkConfig.parse(signed)).toEqual(signed);
  });

  it.each([
    ["sampleRate above 1", { sampleRate: 1.5 }],
    ["negative version", { version: -1 }],
    ["bad allowlist host", { ssrfAllowlist: ["http://x.com/path"] }],
    ["bad virtual patch fingerprint", { virtualPatches: ["nope"] }],
  ])("rejects SdkConfig with %s", (_name, change) => {
    expect(SdkConfig.safeParse({ ...sdkConfig, ...change }).success).toBe(false);
  });

  it("rejects a non-base64 signature", () => {
    expect(
      SignedSdkConfig.safeParse({ config: sdkConfig, kid: "k1", signature: "!!" }).success,
    ).toBe(false);
  });
});

describe("domain events", () => {
  const envelope = {
    id: "evt_1",
    orgId: "org_1",
    streamType: "incident",
    streamId: "inc_1",
    version: 1,
    actor: "system",
    createdAt: "2026-12-08T10:00:00Z",
  };

  it("validates payloads per type", () => {
    const opened = {
      ...envelope,
      type: "IncidentOpened",
      payload: {
        appId: "app_1",
        environmentId: "env_1",
        fingerprint: "ce9cff09f408285ea5bc86bc8e232f1c",
        detector: "sql_injection",
        severity: "critical",
        route: "GET /api/users",
        sink: "pg.Client.query",
        appFrame: null,
        origin: "production",
        firstDetectionId: "det_1",
      },
    };
    expect(DomainEvent.parse(opened)).toEqual(opened);
    expect(
      DomainEvent.safeParse({ ...opened, payload: { ...opened.payload, origin: "x" } }).success,
    ).toBe(false);
  });

  it("rejects an event whose stream type does not match its type", () => {
    const lifted = { ...envelope, type: "VirtualPatchLifted", payload: { reason: "resolved" } };
    expect(DomainEvent.safeParse(lifted).success).toBe(false);
    expect(DomainEvent.safeParse({ ...lifted, streamType: "virtual_patch" }).success).toBe(true);
  });

  it.each(["system", "sdk", "agent", "user:usr_01"])("accepts actor %s", (actor) => {
    const e = { ...envelope, actor, type: "NeedsHuman", payload: { reason: "x" } };
    expect(DomainEvent.safeParse(e).success).toBe(true);
  });

  it("rejects unknown actors and versions below 1", () => {
    const e = { ...envelope, type: "NeedsHuman", payload: { reason: "x" } };
    expect(DomainEvent.safeParse({ ...e, actor: "root" }).success).toBe(false);
    expect(DomainEvent.safeParse({ ...e, version: 0 }).success).toBe(false);
  });

  it("restricts FixAttemptFailed reasons to the documented set", () => {
    const e = {
      ...envelope,
      type: "FixAttemptFailed",
      payload: { fixAttemptId: "fix_1", reason: "budget_exceeded", detail: "" },
    };
    expect(DomainEvent.safeParse(e).success).toBe(true);
    expect(
      DomainEvent.safeParse({ ...e, payload: { ...e.payload, reason: "bored" } }).success,
    ).toBe(false);
  });
});

describe("fix agent outputs", () => {
  it("accepts a valid FixReport and enforces length limits", () => {
    expect(FixReport.parse(fixReport)).toEqual(fixReport);
    expect(FixReport.safeParse({ ...fixReport, summary: "a".repeat(501) }).success).toBe(false);
    expect(FixReport.safeParse({ ...fixReport, status: "maybe" }).success).toBe(false);
  });

  it("accepts a VerifyResult", () => {
    const v = {
      installOk: true,
      baselineCode: 0,
      beforeCode: 1,
      afterCode: 0,
      baselineFailing: [],
      afterFailing: [],
      verdict: "pass",
      reason: "replay test failed before and passed after",
    };
    expect(VerifyResult.parse(v)).toEqual(v);
  });
});

describe("API error body", () => {
  it("accepts documented codes only", () => {
    const body = { error: { code: "rate_limited", message: "slow down", requestId: "req_1" } };
    expect(ApiErrorBody.parse(body)).toEqual(body);
    expect(ApiErrorBody.safeParse({ error: { ...body.error, code: "teapot" } }).success).toBe(
      false,
    );
  });
});
