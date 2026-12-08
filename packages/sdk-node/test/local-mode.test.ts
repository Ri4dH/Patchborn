import type { IncomingMessage, ServerResponse } from "node:http";
import type { DetectionEvent } from "@patchborn/shared/schemas";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/context/request-context.js";
import { PatchbornBlockedError } from "../src/errors.js";
import { expressErrorHandler } from "../src/express-error-handler.js";
import { patchborn } from "../src/index.js";
import { LocalReporter } from "../src/reporter/local.js";
import { getState } from "../src/state.js";
import { installForTest } from "./helpers/sdk.js";

const { agent } = installForTest();
const event = {
  decision: "blocked",
  detector: "sql_injection",
  id: "det_1",
} as unknown as DetectionEvent;

afterEach(() => vi.restoreAllMocks());

describe("LocalReporter (M1.8)", () => {
  it("prints one JSON line per detection", () => {
    const lines: string[] = [];
    vi.spyOn(agent.log, "line").mockImplementation((l) => lines.push(l));
    new LocalReporter(agent, () => 0).report(event);
    expect(JSON.parse(lines[0] as string)).toMatchObject({
      patchborn: "blocked",
      detector: "sql_injection",
    });
  });

  it("rate-limits to 20 lines per 10 s and summarizes the rest", () => {
    const lines: string[] = [];
    vi.spyOn(agent.log, "line").mockImplementation((l) => lines.push(l));
    let now = 1_000_000;
    const r = new LocalReporter(agent, () => now);
    for (let i = 0; i < 50; i++) r.report(event);
    expect(lines).toHaveLength(20);
    now += 10_000;
    r.report(event);
    expect(JSON.parse(lines[20] as string)).toEqual({ patchborn: "suppressed", count: 30 });
    expect(lines).toHaveLength(22);
  });
});

function fakeRes() {
  const res = {
    statusCode: 200,
    headersSent: false,
    headers: {} as Record<string, string>,
    body: "",
  };
  return Object.assign(res, {
    setHeader(k: string, v: string) {
      res.headers[k] = v;
    },
    end(b: string) {
      res.body = b;
    },
  });
}

describe("expressErrorHandler", () => {
  it("renders blocked errors as 403 JSON with the event id", () => {
    const res = fakeRes();
    const next = vi.fn();
    expressErrorHandler()(
      new PatchbornBlockedError("sql_injection", "fp", "det_42"),
      {} as IncomingMessage,
      res as unknown as ServerResponse,
      next,
    );
    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body)).toEqual({ error: "blocked", requestId: "det_42" });
    expect(next).not.toHaveBeenCalled();
  });

  it("passes other errors through unchanged", () => {
    const err = new Error("boom");
    const next = vi.fn();
    expressErrorHandler()(err, {} as IncomingMessage, fakeRes() as unknown as ServerResponse, next);
    expect(next).toHaveBeenCalledWith(err);
  });

  it("recognizes blocked errors from another SDK copy by code", () => {
    const foreign = Object.assign(new Error("x"), { code: "PATCHBORN_BLOCKED", eventId: "det_9" }); // brand-check: allow
    const res = fakeRes();
    expressErrorHandler()(
      foreign,
      {} as IncomingMessage,
      res as unknown as ServerResponse,
      vi.fn(),
    );
    expect(res.statusCode).toBe(403);
  });
});

describe("patchborn.setUser", () => {
  it("stores only a salted hash on the current request", () => {
    const ctx = createRequestContext({ url: "/", headers: {} } as IncomingMessage, null);
    getState().als.run(ctx, () => patchborn.setUser({ id: "user_123" }));
    expect(ctx.userIdHash).toMatch(/^[0-9a-f]{64}$/);
    expect(ctx.userIdHash).not.toContain("user_123");
  });

  it("is a no-op outside a request", () => {
    expect(() => patchborn.setUser({ id: 1 })).not.toThrow();
  });

  it("shutdown resolves", async () => {
    await expect(patchborn.shutdown()).resolves.toBeUndefined();
  });
});
