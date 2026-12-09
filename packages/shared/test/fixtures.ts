/** Valid sample objects shaped exactly like the examples in docs/10. */
export const stackFrame = {
  file: "src/routes/users.ts",
  line: 42,
  column: 7,
  function: "getUsers",
};

export const detectionEvent = {
  type: "detection",
  id: "01JEXAMPLE00000000000000AA",
  at: "2026-12-08T10:00:00.000Z",
  detector: "sql_injection",
  decision: "blocked",
  reason: "SQL_TOKEN_SPAN",
  severity: "critical",
  confidence: "high",
  fingerprint: "ce9cff09f408285ea5bc86bc8e232f1c",
  virtualPatch: false,
  sink: "pg.Client.query",
  route: { method: "GET", template: "/api/users", path: "/api/users" },
  input: { source: "query", path: "sort", snippet: "name; DROP TABLE users--" },
  operationSnippet: "SELECT * FROM users ORDER BY name; DROP TABLE users--",
  appFrame: stackFrame,
  appFrames: [stackFrame],
  gitSha: "abc1234",
  ipHash: null,
  userIdHash: null,
  probeRunId: null,
};

export const modes = {
  sql_injection: "monitor",
  shell_injection: "monitor",
  path_traversal: "block",
  ssrf: "off",
  nosql_injection: "monitor",
  prompt_injection: "monitor",
};

export const heartbeat = {
  instanceId: "01JEXAMPLE00000000000000BB",
  sdkVersion: "0.1.0",
  nodeVersion: "v24.11.0",
  framework: [{ name: "express", version: "5.1.0" }],
  libraries: [{ name: "pg", version: "8.16.0" }],
  gitSha: "unknown",
  hostnameHash: "0123456789abcdef",
  configVersion: null,
  mode: modes,
  uptimeSec: 12,
  counters: {
    requests: 10,
    sinkCalls: 20,
    detections: 1,
    blocks: 1,
    internalErrors: 0,
    droppedEvents: 0,
    configSignatureErrors: 0,
    p99InspectMicros: 3.5,
  },
  routes: [{ method: "GET", template: "/api/users", paramNames: [], hits: 10 }],
};

export const sdkConfig = {
  version: 3,
  appId: "app_01JEXAMPLE",
  environmentId: "env_01JEXAMPLE",
  modes,
  virtualPatches: ["ce9cff09f408285ea5bc86bc8e232f1c"],
  ssrfAllowlist: ["hooks.partner.com", "*.example.com"],
  ipHashSalt: "salt",
  sampleRate: 1,
  probe: { enabled: false, nonceKeys: [] },
  killSwitch: false,
  issuedAt: "2026-12-08T10:00:00Z",
  expiresAt: "2026-12-15T10:00:00Z",
};

export const fixReport = {
  status: "fixed",
  summary: "Sort parameter was concatenated into ORDER BY.",
  rootCause: "getUsers interpolates req.query.sort into SQL.",
  fixDescription: "Map sort through an allowlist of columns.",
  safePattern: "identifier allowlist",
  testFile: "test/users.sqli.test.ts",
  commands: {
    install: "pnpm install",
    test: "pnpm test",
    singleTest: "pnpm vitest run test/users.sqli.test.ts",
  },
  results: {
    baseline: { exitCode: 0, failingTests: [] },
    before: { exitCode: 1 },
    after: { exitCode: 0, failingTests: [] },
  },
  risks: ["Unknown sort values now fall back to name ASC."],
};
