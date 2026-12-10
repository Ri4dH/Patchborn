import { fileURLToPath } from "node:url";
import { fixSuggestion, getIncident, withOrg } from "@patchborn/db";
import { InMemoryJobQueue } from "@patchborn/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FixDeps } from "../src/fix/context.js";
import { DEMO_PR_SCHEME, demoFixDeps, RECORDED_LABEL } from "../src/fix/demo.js";
import { handleFixStart } from "../src/fix/pipeline.js";
import { openIncident, workerDeps } from "./fix-fixtures.js";
import { seedTenant, startTestDb, type Tenant, type TestDb } from "./helpers.js";

const EXAMPLE = fileURLToPath(new URL("../../../examples/vulnerable-express/", import.meta.url));
const FIXES = fileURLToPath(new URL("../demo/fixes/", import.meta.url));
let t: TestDb;
let A: Tenant;
beforeAll(async () => {
  t = await startTestDb();
  A = await seedTenant(t.db, "alpha");
}, 180_000);
afterAll(async () => {
  await t?.stop();
});

describe("demo mode: recorded fixes through the real pipeline (ADR-0033)", () => {
  it("validates the recorded patch against the example app's real files and proposes it", async () => {
    const incidentId = await openIncident(t.db, A, "d".repeat(32));
    const deps = {
      ...workerDeps(t.db, new InMemoryJobQueue()),
      fix: demoFixDeps(EXAMPLE, "acme/shop", FIXES),
    };
    const r = await handleFixStart(deps, deps.fix as FixDeps, {
      orgId: A.orgId,
      incidentId,
      manual: false,
    });
    expect(r).toMatchObject({ outcome: "pr_opened", prUrl: `${DEMO_PR_SCHEME}1` });
    const inc = await withOrg(t.db, A, (tx) => getIncident(tx, incidentId));
    expect(inc.status).toBe("fix_proposed");
    const fix = await withOrg(t.db, A, (tx) => fixSuggestion(tx, incidentId));
    expect(fix.patch).toMatchObject({ stage: "verified" });
    expect(fix.patch?.patch).toContain("SORT_COLUMNS");
    expect(fix.patch?.patch).toContain("test/users.replay.test.ts");
    const summary = (fix.analysis?.report as { summary?: string } | undefined)?.summary ?? "";
    expect(summary.startsWith(RECORDED_LABEL)).toBe(true);
  });

  it("every recorded fix passes patch validation against the example app", async () => {
    const { validatePatch } = await import("../src/fix/validate.js");
    const { detectProject } = await import("../src/fix/bundle/project.js");
    const { readFileSync } = await import("node:fs");
    const index = JSON.parse(readFileSync(`${FIXES}index.json`, "utf8")) as Record<
      string,
      { appFrameFile: string }
    >;
    const project = detectProject(readFileSync(`${EXAMPLE}package.json`, "utf8"), {
      pnpm: false,
      yarn: false,
    });
    expect(project?.runner).toBe("vitest");
    for (const [id, f] of Object.entries(index)) {
      const v = await validatePatch(readFileSync(`${FIXES}${id}.patch`, "utf8"), {
        callPath: [f.appFrameFile],
        testGlob: project?.testGlob as RegExp,
        readOriginal: async (p) => {
          try {
            return readFileSync(`${EXAMPLE}${p}`, "utf8");
          } catch {
            return null;
          }
        },
      });
      expect(v.ok ? "ok" : `${id}: ${v.check} ${v.detail}`).toBe("ok");
    }
  });
});
