import { ENV_VARS } from "@patchborn/shared";
import { describe, expect, it } from "vitest";
import { onboardingPrBody } from "../src/onboarding/handler.js";
import {
  type OnboardingPlan,
  planOnboarding,
  withRegisterFlag,
  withRegisterImport,
} from "../src/onboarding/plan.js";

const repo = (files: Record<string, string>) => async (p: string) => files[p] ?? null;
const pkg = (o: object, indent: string | number = 2) => `${JSON.stringify(o, null, indent)}\n`;
const plan = async (files: Record<string, string>) => {
  const r = await planOnboarding(repo(files), "0.1.0-beta.0");
  if ("skip" in r) throw new Error(r.skip);
  return r;
};
const file = (p: OnboardingPlan, path: string) => p.files.find((f) => f.path === path)?.content;

describe("onboarding PR plan (M5.1)", () => {
  it("start script: adds --import to a single node launch, keeps other flags", () => {
    expect(withRegisterFlag("node --enable-source-maps dist/server.js")).toBe(
      "node --import @patchborn/node/register --enable-source-maps dist/server.js",
    );
    expect(withRegisterFlag("NODE_ENV=production node dist/index.js")).toBe(
      "NODE_ENV=production node --import @patchborn/node/register dist/index.js",
    );
    expect(withRegisterFlag("tsx src/index.ts")).toBe(
      "tsx --import @patchborn/node/register src/index.ts",
    );
    expect(withRegisterFlag("node scripts/migrate.js && node dist/server.js")).toBeNull();
    expect(withRegisterFlag("next start")).toBeNull();
    expect(withRegisterFlag("node --import @patchborn/node/register dist/server.js")).toBeNull();
  });

  it("entry import: first statement, after a shebang or 'use strict', ESM or CJS", () => {
    expect(withRegisterImport('import express from "express";\n', true).split("\n")[0]).toMatch(
      /^import "@patchborn\/node\/register";/,
    );
    const cjs = withRegisterImport(
      '#!/usr/bin/env node\n"use strict";\nconst x = require("x");\n',
      false,
    ).split("\n");
    expect(cjs.slice(0, 3)).toEqual([
      "#!/usr/bin/env node",
      '"use strict";',
      expect.stringMatching(/^require\("@patchborn\/node\/register"\);/),
    ]);
  });

  it("node start script → dependency (sorted, same indentation) + script + README", async () => {
    const p = await plan({
      "package.json": pkg(
        {
          name: "shop",
          type: "module",
          scripts: { build: "tsc", start: "node dist/server.js" },
          dependencies: { pg: "8", express: "5" },
        },
        4,
      ),
      "pnpm-lock.yaml": "lockfileVersion: 9",
      "README.md": "# shop\n\nOur store.\n",
    });
    expect(p).toMatchObject({ method: "start-script", packageManager: "pnpm", manualReason: null });
    const out = file(p, "package.json") as string;
    expect(out).toContain('\n    "scripts"'); // 4-space indentation kept
    const json = JSON.parse(out);
    expect(Object.keys(json.dependencies)).toEqual(["@patchborn/node", "express", "pg"]);
    expect(json.dependencies["@patchborn/node"]).toBe("^0.1.0-beta.0");
    expect(json.scripts.start).toBe("node --import @patchborn/node/register dist/server.js");
    expect(file(p, "README.md")).toMatch(
      /^# shop\n\nOur store\.\n\n## Runtime protection \(Patchborn\)/,
    );
    expect(file(p, "README.md")).toContain(ENV_VARS.token);
  });

  it("no usable start script → first line of main / a common entry file", async () => {
    const p = await plan({
      "package.json": pkg({
        name: "api",
        main: "./server.js",
        scripts: { start: "pm2-runtime server.js" },
      }),
      "server.js": 'const express = require("express");\n',
    });
    expect(p.method).toBe("entry-import");
    expect(file(p, "server.js")).toMatch(/^require\("@patchborn\/node\/register"\);/);
    const ts = await plan({
      "package.json": pkg({ name: "ts", scripts: { dev: "tsx watch src/index.ts" } }),
      "src/index.ts": "export {};\n",
    });
    expect(file(ts, "src/index.ts")).toMatch(/^import "@patchborn\/node\/register";/);
    // no dependencies block yet: added after scripts
    expect(Object.keys(JSON.parse(file(ts, "package.json") as string))).toEqual([
      "name",
      "scripts",
      "dependencies",
    ]);
  });

  it("nothing to hook → manual step explained; README created", async () => {
    const p = await plan({
      "package.json": pkg({ name: "web", scripts: { start: "next start" } }),
    });
    expect(p).toMatchObject({
      method: "manual",
      manualReason: expect.stringMatching(/next start/),
    });
    expect(file(p, "README.md")).toMatch(/^# web\n/);
    expect(onboardingPrBody(p, "https://app.example.test/apps/a/setup")).toMatch(/One manual step/);
  });

  it("skips repos that already have the SDK or no package.json", async () => {
    expect(await planOnboarding(repo({}), "1.0.0")).toEqual({
      skip: "no package.json at the repository root",
    });
    expect(
      await planOnboarding(
        repo({ "package.json": pkg({ dependencies: { "@patchborn/node": "^0.1.0" } }) }),
        "1.0.0",
      ),
    ).toEqual({ skip: "@patchborn/node is already a dependency" });
    expect(await planOnboarding(repo({ "package.json": "{" }), "1.0.0")).toEqual({
      skip: "package.json is not valid JSON",
    });
  });

  it("PR body: lockfile step with the repo's package manager, token step, safety notes", async () => {
    const p = await plan({
      "package.json": pkg({ name: "a", scripts: { start: "node index.js" } }),
      "yarn.lock": "",
    });
    const body = onboardingPrBody(p, "https://app.example.test/apps/a/setup");
    expect(body).toContain("run `yarn install` and push");
    expect(body).toContain(`Set \`${ENV_VARS.token}\``);
    expect(body).toContain("never merges");
    expect(body).not.toMatch(/pb_(live|test)_/);
  });
});
