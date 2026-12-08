import { fileURLToPath } from "node:url";
import { ENV_VARS } from "@patchborn/shared";
import { describe, expect, it } from "vitest";
import { lastJson, runNode } from "./helpers/run-node.js";

interface FixtureStatus {
  installed: boolean;
  enabled: boolean;
  hooks: { cjs: boolean; esm: boolean };
  libraries: { name: string; version: string }[];
  modes: Record<string, string>;
  counters: { internalErrors: number };
  emitWrapped: boolean;
}

const clean = {
  [ENV_VARS.disable]: undefined,
  [ENV_VARS.mode]: undefined,
  [ENV_VARS.token]: undefined,
};

describe("register entry (M1.1)", () => {
  it("loads in a CommonJS app and hooks libraries loaded with require", async () => {
    const run = await runNode(["status-cjs.cjs"], clean);
    expect(run.code, run.stderr).toBe(0);
    const s = lastJson<FixtureStatus>(run.stdout);
    expect(s.installed).toBe(true);
    expect(s.enabled).toBe(true);
    expect(s.hooks.cjs).toBe(true);
    expect(s.libraries.map((l) => l.name)).toContain("express");
    expect(s.libraries.find((l) => l.name === "express")?.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(s.counters.internalErrors).toBe(0);
  });

  it("loads in an ESM app via --import and hooks libraries loaded with import", async () => {
    const run = await runNode(["--import", "@patchborn/node/register", "status-esm.mjs"], clean);
    expect(run.code, run.stderr).toBe(0);
    const s = lastJson<FixtureStatus>(run.stdout);
    expect(s.installed).toBe(true);
    expect(s.hooks.esm).toBe(true);
    expect(s.libraries.map((l) => l.name)).toContain("express");
    expect(s.counters.internalErrors).toBe(0);
  });

  it("loads when imported as the first line of an ESM app (no --import)", async () => {
    const run = await runNode(["status-esm-first-line.mjs"], clean);
    expect(run.code, run.stderr).toBe(0);
    const s = lastJson<FixtureStatus>(run.stdout);
    expect(s.installed).toBe(true);
    // express's main module bypasses require under ESM, but its internal files do not
    expect(s.libraries.map((l) => l.name)).toContain("express");
  });

  it("defaults every detector to monitor and honors the mode override", async () => {
    const run = await runNode(["status-cjs.cjs"], { ...clean, [ENV_VARS.mode]: "block" });
    const s = lastJson<FixtureStatus>(run.stdout);
    expect(Object.values(s.modes).every((m) => m === "block")).toBe(true);
    const def = lastJson<FixtureStatus>((await runNode(["status-cjs.cjs"], clean)).stdout);
    expect(Object.values(def.modes).every((m) => m === "monitor")).toBe(true);
  });

  it.each(["true", "1"])("kill switch %s: register does nothing", async (value) => {
    for (const args of [
      ["status-cjs.cjs"],
      ["--import", "@patchborn/node/register", "status-esm.mjs"],
    ]) {
      const run = await runNode(args, { ...clean, [ENV_VARS.disable]: value });
      expect(run.code, run.stderr).toBe(0);
      const s = lastJson<FixtureStatus>(run.stdout);
      expect(s.installed).toBe(false);
      expect(s.hooks).toEqual({ cjs: false, esm: false });
      expect(s.libraries).toEqual([]);
      expect(s.emitWrapped).toBe(false);
    }
  });

  it("never keeps the process alive (all timers unref'd, no handles)", async () => {
    const t0 = Date.now();
    const run = await runNode(
      ["-r", "@patchborn/node/register", "-e", "require('express'); require('pg');"],
      clean,
    );
    expect(run.code, run.stderr).toBe(0);
    expect(Date.now() - t0).toBeLessThan(5000);
  });

  it("ESM named imports of builtins see functions patched with wrapMethod", async () => {
    const patchModule = fileURLToPath(new URL("../src/util/patch.ts", import.meta.url));
    const run = await runNode(["builtin-esm-sync.mjs"], { PATCH_MODULE: patchModule });
    expect(run.code, run.stderr).toBe(0);
    const out = lastJson<{ named: string; name: string; length: number; original: string[] }>(
      run.stdout,
    );
    expect(out.named.startsWith("wrapped:")).toBe(true);
    expect([out.name, String(out.length)]).toEqual(out.original);
  });
});
