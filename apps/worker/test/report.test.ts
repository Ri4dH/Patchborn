import { FixReport } from "@patchborn/shared/schemas";
import { describe, expect, it } from "vitest";
import { clampReportProse } from "../src/fix/attempt.js";

const valid = {
  status: "fixed",
  summary: "s",
  rootCause: "r",
  fixDescription: "f",
  safePattern: "Allowlist for identifiers",
  testFile: "test/users.replay.test.ts",
  commands: {
    install: "npm ci",
    test: "npm test",
    singleTest: "npx vitest run test/users.replay.test.ts",
  },
  results: {
    baseline: { exitCode: 0, failingTests: [] },
    before: { exitCode: 1 },
    after: { exitCode: 0, failingTests: [] },
  },
  risks: [],
};

describe("clampReportProse (first live run: a good fix was rejected for a verbose field)", () => {
  it("clamps over-long prose so a working fix is not rejected for verbosity", () => {
    const raw = {
      ...valid,
      safePattern: "x".repeat(260),
      summary: "y".repeat(900),
      risks: ["z".repeat(700)],
    };
    expect(FixReport.safeParse(raw).success).toBe(false);
    const r = FixReport.safeParse(clampReportProse(raw));
    expect(r.success).toBe(true);
    expect(r.data?.safePattern).toHaveLength(200);
    expect(r.data?.safePattern.endsWith("…")).toBe(true);
  });

  it("does not clamp fields the worker acts on: commands and the test file stay strict", () => {
    const raw = { ...valid, commands: { ...valid.commands, test: "t".repeat(600) } };
    expect(FixReport.safeParse(clampReportProse(raw)).success).toBe(false);
  });

  it("leaves non-objects and missing fields alone", () => {
    expect(clampReportProse(null)).toBeNull();
    expect(clampReportProse("text")).toBe("text");
    expect(FixReport.safeParse(clampReportProse({ status: "fixed" })).success).toBe(false);
  });
});
