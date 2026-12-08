import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import {
  captureAppFrames,
  isAppFrame,
  parseStack,
  relativize,
  toAppFrames,
} from "../src/stack/capture.js";
import { lastJson, runNode } from "./helpers/run-node.js";
import { installForTest } from "./helpers/sdk.js";

installForTest(); // enables source maps like register does

describe("parseStack", () => {
  it("parses named, anonymous, async, constructor and file-URL frames", () => {
    const stack = [
      "Error",
      "    at getUsers (/app/dist/routes/users.js:12:5)",
      "    at async Promise.all (index 0)",
      "    at async handler (/app/dist/a.js:3:7)",
      "    at new Repo (/app/dist/repo.js:1:2)",
      "    at /app/dist/anon.js:4:9",
      "    at Object.<anonymous> (/app/dist/main.js:9:1)",
      "    at Layer.handleRequest [as handle] (/app/node_modules/router/lib/layer.js:152:17)",
      "    at file:///app/dist/esm.js:2:3",
      "    at node:internal/process/task_queues:105:5",
      "    at spawnSync (shell: true) (/app/test/a.test.ts:53:5)",
    ].join("\n");
    expect(parseStack(stack)).toEqual([
      { file: "/app/dist/routes/users.js", line: 12, column: 5, function: "getUsers" },
      { file: "/app/dist/a.js", line: 3, column: 7, function: "handler" },
      { file: "/app/dist/repo.js", line: 1, column: 2, function: "Repo" },
      { file: "/app/dist/anon.js", line: 4, column: 9, function: null },
      { file: "/app/dist/main.js", line: 9, column: 1, function: null },
      {
        file: "/app/node_modules/router/lib/layer.js",
        line: 152,
        column: 17,
        function: "Layer.handleRequest",
      },
      { file: "/app/dist/esm.js", line: 2, column: 3, function: null },
      { file: "node:internal/process/task_queues", line: 105, column: 5, function: null },
      { file: "/app/test/a.test.ts", line: 53, column: 5, function: "spawnSync (shell: true)" },
    ]);
  });
});

describe("app-frame filtering", () => {
  it("drops node internals, node_modules and the SDK, keeps app code", () => {
    expect(isAppFrame("node:internal/x", null)).toBe(false);
    expect(isAppFrame("/app/node_modules/pg/lib/client.js", null)).toBe(false);
    expect(isAppFrame("/sdk/dist/register.js", "/sdk/dist/")).toBe(false);
    expect(isAppFrame("/app/src/routes/users.ts", "/sdk/dist/")).toBe(true);
  });

  it("makes paths repo-relative and limits to 10 frames", () => {
    expect(relativize("/app/src/a.ts", "/app")).toBe("src/a.ts");
    expect(relativize("/elsewhere/a.ts", "/app")).toBe("/elsewhere/a.ts");
    const many = Array.from({ length: 30 }, (_, i) => ({
      file: `/app/src/f${i}.ts`,
      line: i,
      column: 1,
      function: null,
    }));
    expect(toAppFrames(many, null, "/app")).toHaveLength(10);
  });

  it("excludes the SDK's own frames from a live capture", () => {
    const frames = captureAppFrames();
    expect(frames[0]?.file).toMatch(/test\/stack\.test\.ts$/);
    expect(frames.some((f) => f.file.includes("src/stack/capture"))).toBe(false);
  });
});

describe("source maps (M1.7)", () => {
  it("points the app frame at the TypeScript source line (Node source maps)", async () => {
    const source = [
      "// compiled by the test with a source map",
      "interface Row { id: number }",
      "",
      "export function getUsers(run: () => Row[]): Row[] {",
      "  const sql: string = 'SELECT 1';",
      "  void sql;",
      "  return run();",
      "}",
    ].join("\n");
    const dir = mkdtempSync(join(tmpdir(), "pb-sourcemap-"));
    const out = ts.transpileModule(source, {
      fileName: "users.ts",
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        sourceMap: true,
      },
    });
    writeFileSync(join(dir, "users.ts"), source);
    writeFileSync(
      join(dir, "users.js"),
      out.outputText.replace(/\/\/# sourceMappingURL=.*$/m, "//# sourceMappingURL=users.js.map"),
    );
    writeFileSync(join(dir, "users.js.map"), out.sourceMapText ?? "");
    const capture = fileURLToPath(new URL("../src/stack/capture.ts", import.meta.url));
    const script = [
      "process.setSourceMapsEnabled(true);",
      `const { captureAppFrames } = await import(${JSON.stringify(capture)});`,
      "const { createRequire } = await import('node:module');",
      `const mod = createRequire(import.meta.url)(${JSON.stringify(join(dir, "users.js"))});`,
      "console.log(JSON.stringify(mod.getUsers(() => captureAppFrames())));",
    ].join("\n");
    const run = await runNode(["--input-type=module", "-e", script]);
    expect(run.code, run.stderr).toBe(0);
    const frames = lastJson<{ file: string; line: number; function: string | null }[]>(run.stdout);
    const frame = frames.find((f) => f.function === "getUsers");
    expect(frame?.file.endsWith("users.ts")).toBe(true);
    expect(frame?.line).toBe(7);
  });
});
