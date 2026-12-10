import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { detectProject, parseDiff, validatePatch } from "@patchborn/worker";
import { describe, expect, it } from "vitest";
import { type EvalCase, loadCases } from "../src/cases.ts";
import { grade, materialize } from "../src/grade.ts";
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

describe("grader environment", () => {
  it("a work copy is a git checkout with the base commit, like a pull request's CI", () => {
    // live eval (2026-12-10): an agent test ran `git log` on a file; the plain folder had no history
    const dir = materialize(loadCases(["fastify-shell-gitlog"])[0] as EvalCase, { "x.txt": "y" });
    const log = execFileSync("git", ["-C", dir, "log", "--format=%s", "--", "package.json"], {
      encoding: "utf8",
    });
    expect(log.trim()).toBe("base");
    expect(
      execFileSync("git", ["-C", dir, "status", "--porcelain"], { encoding: "utf8" }),
    ).toContain("x.txt");
  });

  it("resolves every dependency a case repo declares (agent tests may import them)", () => {
    // live eval (2026-12-10): three verified fixes failed grading because the agent's replay
    // tests imported express/fastify, which the repos declare but the grader did not provide.
    // Resolved in a child process without NODE_PATH: ESM imports in the grader ignore it.
    const deps = new Set<string>();
    for (const c of loadCases()) {
      const pkg = JSON.parse(c.repo["package.json"] ?? "{}") as Record<
        string,
        Record<string, string>
      >;
      for (const d of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) deps.add(d);
    }
    const work = fileURLToPath(new URL("../.work/", import.meta.url));
    mkdirSync(work, { recursive: true });
    const script = `const m=[];for(const d of ${JSON.stringify([...deps])}){try{require.resolve(d+"/package.json",{paths:[process.cwd()]})}catch{m.push(d)}}process.stdout.write(JSON.stringify(m))`;
    const out = execFileSync(process.execPath, ["-e", script], {
      cwd: work,
      env: { ...process.env, NODE_PATH: "" },
      encoding: "utf8",
    });
    expect(JSON.parse(out)).toEqual([]);
  });
});
