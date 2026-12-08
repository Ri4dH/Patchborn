import type { IncidentRow } from "@patchborn/db";
import { FakeGitHubApp } from "@patchborn/github";
import type { FixReport, VerifyResult } from "@patchborn/shared/schemas";
import { describe, expect, it } from "vitest";
import { parseDiff } from "../src/fix/diff.js";
import { buildPrBody, fixBranch, openFixPullRequest, plain, prTitle } from "../src/fix/pr.js";

const incident = {
  id: "inc_01JABCDEFGHJKMNPQRSTVWXYZ0",
  detector: "sql_injection",
  route: "GET /api/users",
  detectionCount: 14,
  blockedCount: 12,
  firstSeen: new Date("2026-12-01T00:00:00Z"),
  lastSeen: new Date("2026-12-08T00:00:00Z"),
  appFrame: { file: "src/routes/users.ts", line: 42, function: "getUsers" },
} as unknown as IncidentRow;
const report: FixReport = {
  status: "fixed",
  summary: "The sort parameter was concatenated into ORDER BY.",
  rootCause: "User input reached SQL as an identifier. <img src=x onerror=alert(1)> @everyone",
  fixDescription: "Sort columns go through an allowlist.",
  safePattern: "Allowlist for identifiers",
  testFile: "test/users.replay.test.ts",
  commands: { install: "pnpm i", test: "pnpm test", singleTest: "pnpm vitest run x" },
  results: {
    baseline: { exitCode: 0, failingTests: [] },
    before: { exitCode: 1 },
    after: { exitCode: 0, failingTests: [] },
  },
  risks: ["Unknown sort values now fall back to id."],
};
const verify: VerifyResult = {
  installOk: true,
  baselineCode: 0,
  beforeCode: 1,
  afterCode: 0,
  baselineFailing: [],
  afterFailing: [],
  verdict: "pass",
  reason: "replay test fails before and passes after; test suite passes",
};
const DIFF =
  'diff --git a/src/routes/users.ts b/src/routes/users.ts\n--- a/src/routes/users.ts\n+++ b/src/routes/users.ts\n@@ -1,2 +1,2 @@\n-const q = `ORDER BY ${sort}`;\n+const q = `ORDER BY ${SORTS[sort] ?? "id"}`;\n export {};\ndiff --git a/test/users.replay.test.ts b/test/users.replay.test.ts\nnew file mode 100644\n--- /dev/null\n+++ b/test/users.replay.test.ts\n@@ -0,0 +1 @@\n+it("replays", () => {});\n';

function setup(headContent: string) {
  const gh = new FakeGitHubApp();
  gh.heads.set("acme/shop#main", "head111");
  gh.files.set("acme/shop@head111:src/routes/users.ts", headContent);
  gh.files.set(
    "acme/shop@abc1234:src/routes/users.ts",
    "const q = `ORDER BY ${sort}`;\nexport {};\n",
  );
  return gh;
}
const input = (body = (n: string | null) => `body:${n ?? ""}`) => ({
  installationId: 42,
  repoFullName: "acme/shop",
  defaultBranch: "main",
  targetSha: "abc1234",
  incidentId: incident.id,
  attemptNo: 1,
  files: parseDiff(DIFF),
  title: prTitle(incident, report),
  body,
});

describe("PR creation (M4.7)", () => {
  it("commits on default-branch HEAD when the patch applies there, labels it, never merges", async () => {
    const gh = setup("const q = `ORDER BY ${sort}`;\nexport {};\n");
    const pr = await openFixPullRequest(gh, input());
    expect(gh.commits[0]).toMatchObject({
      baseSha: "head111",
      branch: "patchborn/fix-vwxyz0-1".replace("vwxyz0", incident.id.slice(-10).toLowerCase()),
    });
    expect(gh.commits[0]?.files).toEqual([
      {
        path: "src/routes/users.ts",
        content: 'const q = `ORDER BY ${SORTS[sort] ?? "id"}`;\nexport {};\n',
      },
      { path: "test/users.replay.test.ts", content: 'it("replays", () => {});\n' },
    ]);
    expect(gh.pulls[0]).toMatchObject({
      head: pr.branch,
      base: "main",
      labels: ["security", "patchborn"],
      body: "body:",
    });
    expect(pr.url).toBe("https://github.com/acme/shop/pull/1");
  });

  it("falls back to the deployed SHA with a note when HEAD has moved", async () => {
    const gh = setup("const q = `ORDER BY ${other}`;\nexport {};\n");
    await openFixPullRequest(gh, input());
    expect(gh.commits[0]?.baseSha).toBe("abc1234");
    expect(gh.pulls[0]?.body).toMatch(/does not apply cleanly to `main` HEAD/);
  });

  it("title and branch follow the template", () => {
    expect(prTitle(incident, report)).toBe(
      "fix(security): allowlist for identifiers in getUsers (SQL injection) [Patchborn]",
    );
    expect(fixBranch("inc_01JABC", 2)).toBe("patchborn/fix-01jabc-2");
  });

  it("body has all seven sections, the proof table and sanitized agent text", () => {
    const body = buildPrBody({
      incident,
      report,
      verify,
      testFiles: ["test/users.replay.test.ts"],
      inputSource: "query.sort",
      redactedPayload: "name; DROP TABLE users--",
      quietPeriodHours: 24,
      dashboardUrl: "https://app.example.test/incidents/inc_1",
      baseNote: null,
    });
    for (const h of [
      "## What happened",
      "## Evidence",
      "## Root cause",
      "## The fix",
      "## Proof",
      "## Protection meanwhile",
      "## Rollback",
    ])
      expect(body).toContain(h);
    expect(body).toContain("14 SQL injection attempts on `GET /api/users`");
    expect(body).toContain("| Replay test without the fix | 1 (fails, as it should) |");
    expect(body).toContain("after deployment + 24h without attacks");
    expect(body).not.toContain("<img");
    expect(body).not.toMatch(/@everyone/);
    expect(body).toContain("never merges");
    expect(plain("```")).toBe("```");
  });
});
