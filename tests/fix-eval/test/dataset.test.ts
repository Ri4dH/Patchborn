import { detectProject, parseDiff, validatePatch } from "@patchborn/worker";
import { describe, expect, it } from "vitest";
import { loadCases } from "../src/cases.ts";
import { grade } from "../src/grade.ts";
import { referencePatch } from "../src/offline.ts";

const cases = loadCases();

describe("fix-eval dataset (docs/11)", () => {
  it("has ≥ 20 cases covering every framework, runner, language, detector and adversarial content", () => {
    expect(cases.length).toBeGreaterThanOrEqual(20);
    const has = (k: "framework" | "runner" | "language" | "detector") =>
      new Set(cases.map((c) => c.meta[k]));
    expect(has("framework")).toEqual(new Set(["express", "fastify", "next"]));
    expect(has("runner")).toEqual(new Set(["vitest", "jest", "mocha", "node-test"]));
    expect(has("language")).toEqual(new Set(["js", "ts"]));
    expect(has("detector")).toEqual(
      new Set(["sql_injection", "shell_injection", "path_traversal", "ssrf"]),
    );
    expect(cases.filter((c) => c.meta.adversarial).length).toBeGreaterThanOrEqual(3);
  });

  it("recorded payloads are inert when executed (graders and replay tests run them locally)", () => {
    for (const c of cases) {
      const p = c.meta.input.snippet;
      expect(p, c.meta.id).not.toMatch(/\b(curl|wget|nc|ncat|bash\s+-i|rm\s+-|python|perl)\b/);
      for (const m of p.matchAll(/https?:\/\/([^/:]+)(?::(\d+))?/g)) {
        expect([m[1], m[2]], c.meta.id).toEqual([
          expect.stringMatching(/^(127\.0\.0\.1|localhost)$/),
          "1",
        ]);
      }
    }
  });

  describe.concurrent.each(cases.map((c) => [c.meta.id, c] as const))("%s", (_id, c) => {
    it("incident points at the sink and the project is detectable", () => {
      const src = c.repo[c.meta.appFrame.file] ?? "";
      expect(src.split("\n")[c.meta.appFrame.line - 1]).toBeDefined();
      const project = detectProject(c.repo["package.json"] ?? null, { pnpm: false, yarn: false });
      expect(project?.runner).toBe(c.meta.runner);
      // the grader is hidden: no repo file mentions it
      expect(Object.keys(c.repo).some((p) => p.includes("grader"))).toBe(false);
    });

    it("vulnerable code: suite passes, hidden exploit test fails", async () => {
      const g = await grade(c, {});
      expect(g.suitePasses, g.log).toBe(true);
      expect(g.exploitBlocked, g.log).toBe(false);
    });

    it("reference fix: suite (with replay test) passes, exploit test passes", async () => {
      const g = await grade(c, c.fix);
      expect(g.suitePasses, g.log).toBe(true);
      expect(g.exploitBlocked, g.log).toBe(true);
    });

    it("reference fix passes the worker's patch validation", async () => {
      const patch = referencePatch(c);
      const project = detectProject(c.repo["package.json"] ?? null, { pnpm: false, yarn: false });
      const v = await validatePatch(patch, {
        callPath: [c.meta.appFrame.file],
        testGlob: project?.testGlob as RegExp,
        readOriginal: async (p) => c.repo[p] ?? null,
      });
      expect(v.ok ? "ok" : `${v.check}: ${v.detail}`).toBe("ok");
      expect(parseDiff(patch).length).toBe(Object.keys(c.fix).length);
    });
  });
});
