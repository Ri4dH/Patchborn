# 10 — Contracts (types, events, wire formats)

All types below live in `packages/shared/src/` as **Zod schemas** with inferred TypeScript
types (`export type X = z.infer<typeof X>`). Every boundary validates with them. Changing a
contract = update this doc + schema + tests in the same commit. Wire format changes must be
backward compatible for at least 2 SDK minor versions (cloud accepts old shapes).

## Shared enums

```ts
type DetectorId = "sql_injection" | "shell_injection" | "path_traversal" | "ssrf" | "nosql_injection" | "prompt_injection"; // nosql: M6.3, prompt (monitor-only): M6.4
type Mode = "off" | "monitor" | "block";
type Severity = "critical" | "high" | "medium" | "low";
type Confidence = "high" | "medium";
type InputSource = "query" | "body" | "params" | "cookies" | "headers" | "url";
type Decision = "detected" | "blocked";
```

## SDK → cloud

### `HeartbeatRequest` — `POST /v1/sdk/heartbeat`
```ts
interface HeartbeatRequest {
  instanceId: string;            // random per process start (ulid)
  sdkVersion: string;            // semver
  nodeVersion: string;           // process.version
  framework: { name: "express" | "fastify" | "next" | "http"; version?: string }[];
  libraries: { name: string; version: string }[];   // patched libs only (pg, mysql2, ...)
  gitSha: string | "unknown";
  hostnameHash: string;          // sha256(hostname).slice(0, 16)
  configVersion: number | null;  // version currently applied
  mode: Record<DetectorId, Mode>;
  uptimeSec: number;
  counters: {
    requests: number; sinkCalls: number; detections: number; blocks: number;
    internalErrors: number; droppedEvents: number; configSignatureErrors: number;
    p99InspectMicros: number;    // over the last interval
  };
  routes?: RouteObservation[];   // new/updated routes since last heartbeat (max 200)
}
interface RouteObservation { method: string; template: string; paramNames: string[]; hits: number }
```
Headers: `If-None-Match: "<configVersion>"`.

### `EventBatch` — `POST /v1/sdk/events` (gzip)
```ts
interface EventBatch { instanceId: string; sentAt: string; events: SdkEvent[] } // ≤ 500
type SdkEvent = DetectionEvent | ProbeSeenEvent;

interface DetectionEvent {
  type: "detection";
  id: string;                    // ulid, idempotency key
  at: string;                    // ISO time
  detector: DetectorId;
  decision: Decision;
  reason: "SQL_TOKEN_SPAN" | "SHELL_METACHAR" | "SHELL_SUBSTITUTION" | "ARG_INJECTION"
        | "PATH_ESCAPE" | "PATH_ABSOLUTE" | "PATH_NUL" | "SSRF_PRIVATE_IP" | "SSRF_METADATA"
        | "NOSQL_OPERATOR" | "NOSQL_WHERE" | "PROMPT_INJECTION";
  severity: Severity;
  confidence: Confidence;
  fingerprint: string;           // computeFingerprint() — identical in SDK and cloud
  virtualPatch: boolean;         // blocked because of a virtual patch
  sink: string;                  // e.g. "pg.Client.query"
  route: { method: string; template: string | null; path: string };  // path: redacted, max 200 chars
  input: { source: InputSource; path: string; snippet: string };     // redacted ≤ 256
  operationSnippet: string;      // redacted ≤ 160, window around occurrence
  appFrame: StackFrame | null;
  appFrames: StackFrame[];       // ≤ 10 app frames
  gitSha: string | "unknown";
  ipHash: string | null;         // sha256(ip + orgSalt) — salt delivered in config
  userIdHash: string | null;
  probeRunId: string | null;
}
interface StackFrame { file: string; line: number; column: number; function: string | null }

interface ProbeSeenEvent { type: "probe_seen"; id: string; at: string; runId: string; nonce: string }
```
Response `202 { accepted: number, rejected: { id: string, error: string }[] }`.

### Fingerprint
```ts
// packages/shared/src/fingerprint.ts
computeFingerprint({ detector, sink, appFrameFile, appFrameFunction, routeTemplate }) =
  sha256([detector, sink, appFrameFile ?? "-", appFrameFunction ?? "-", routeTemplate ?? "-"]
         .join("|")).slice(0, 32)
```
`routeTemplate` is the route key `"<METHOD> <template>"`, e.g. `"GET /api/users/:id"`
(`routeKey()` in the same file), or `null` when no template is known (ADR-0002).

Zod schemas are exported from `@patchborn/shared/schemas`; the root `@patchborn/shared`
entry (brand, enums, fingerprint, canonical JSON, redaction) is Zod-free so the SDK can
bundle it without adding runtime dependencies.

## Cloud → SDK

### `SignedSdkConfig`
```ts
interface SdkConfig {
  version: number;                         // monotonic per environment
  appId: string; environmentId: string;
  modes: Record<DetectorId, Mode>;          // a detector missing on read defaults to "monitor"
  virtualPatches: string[];                // fingerprints forced to "block"
  ssrfAllowlist: string[];                 // hostnames, "*.example.com" allowed
  ipHashSalt: string;
  sampleRate: number;                      // 0..1 for "detected" events (blocked always sent)
  probe: { enabled: boolean; nonceKeys: { kid: string; key: string }[] };
  killSwitch: boolean;                     // true → behave as PATCHBORN_DISABLE
  issuedAt: string; expiresAt: string;     // SDK ignores expired configs (keeps last good)
}
interface SignedSdkConfig { config: SdkConfig; kid: string; signature: string } // base64 Ed25519 over canonical JSON
```
Canonical JSON = keys sorted recursively, no whitespace (`packages/shared/src/canonical-json.ts`).

## Domain events (`domain_events.type` + payload)

Incident stream (`stream_type = "incident"`):
| Type | Payload |
|------|---------|
| `IncidentOpened` | `{ appId, environmentId, fingerprint, detector, severity, route, sink, appFrame, origin: "production" \| "self_attack", firstDetectionId }` |
| `DetectionRecorded` | `{ count, blocked, lastSeen, sampleDetectionIds[] }` (aggregated per grouping batch) |
| `IncidentIgnored` | `{ reason, by }` |
| `FixAttemptStarted` | `{ fixAttemptId, attemptNo }` |
| `FixAttemptFailed` | `{ fixAttemptId, reason: "patch_rejected" \| "verification_failed" \| "agent_refused" \| "agent_error" \| "budget_exceeded" \| "cannot_fix" \| "quota_exceeded", detail }` |
| `PullRequestOpened` | `{ fixAttemptId, prNumber, prUrl, branch, headSha }` |
| `PullRequestMerged` | `{ prNumber, mergeCommitSha }` |
| `PullRequestClosed` | `{ prNumber }` |
| `FixDeployed` | `{ deployedSha, instanceId }` |
| `FixIneffective` | `{ detectionId }` |
| `IncidentResolved` | `{ quietPeriodHours }` |
| `IncidentReopened` | `{ detectionId }` |
| `NeedsHuman` | `{ reason }` |

Fix-attempt stream (`stream_type = "fix_attempt"`): `FixSessionCreated {sessionId, agentVersion}`,
`FixPatchProduced {patchSha256, filesChanged, linesChanged}`, `FixPatchRejected {check, detail}`,
`FixVerified {before, after, baseline}`, `FixVerificationFailed {detail}`,
`FixCostRecorded {listCostUsd}`.

Virtual-patch stream: `VirtualPatchActivated {environmentId, fingerprint, reason}`,
`VirtualPatchLifted {reason: "resolved" | "manual"}`.

## Fix agent outputs

### `report.json` (written by fixer to `/mnt/session/outputs/report.json`)
```ts
interface FixReport {
  status: "fixed" | "cannot_fix";
  summary: string;                // ≤ 500 chars, plain language
  rootCause: string;              // ≤ 1000 chars
  fixDescription: string;         // ≤ 1000 chars
  safePattern: string;            // e.g. "parameterized query"
  testFile: string | null;        // repo-relative
  commands: { install: string; test: string; singleTest: string };
  results: {
    baseline: { exitCode: number; failingTests: string[] };
    before:   { exitCode: number };   // replay test without fix → must fail
    after:    { exitCode: number; failingTests: string[] };
  };
  risks: string[];                // behavior changes the reviewer should check
}
```
The worker validates it with Zod; invalid → `FixPatchRejected{check:"report_schema"}`.

### `verify-result` (worker-derived from verifier outputs)
`{ installOk, baselineCode, beforeCode, afterCode, baselineFailing[], afterFailing[], verdict: "pass" | "fail", reason }`

## `@patchborn/testing` (published helper for replay tests)
```ts
import { recordDetections } from "@patchborn/testing";

const { detections, result } = await recordDetections(async () => {
  return request(app).get("/api/users").query({ sort: "name ASC; DROP TABLE users--" });
});
expect(detections).toHaveLength(0);        // after the fix: input no longer changes structure
```
`recordDetections` enables the SDK in-process in `monitor` mode with no network, runs the
callback inside a synthetic request context if none exists, and returns all detections.

## Monthly report (`GET /api/apps/:appId/reports/:yyyy-mm`)
`MonthlyReport` in `packages/shared/src/schemas/report.ts`: `{ appId, appName, month,
generatedAt, preliminary, attacks: { total, blocked, byDetector: { <detector>: { total,
blocked } } }, incidents: { opened, resolved, openAtEnd }, fixes: { prsOpened, prsMerged,
meanTimeToFixHours | null }, openRisks: [{ incidentId, detector, severity, route, status,
ageDays, blockedByVirtualPatch }], coverage: [{ environment, instancesReporting, modes | null }] }`.
`?format=pdf` returns the same data as `application/pdf`. Finished months are served from a
snapshot taken by `reports.monthly` (ADR-0022).

## Error codes (API)
`401 invalid_token`, `403 forbidden`, `404 not_found`, `409 version_conflict`,
`409 state_conflict` (the action is not allowed in the resource's current state, e.g. a fix
for a resolved incident, an onboarding PR without a connected repository), `402 plan_limit` (the org's plan does not
include this: another app, longer retention, Slack; the message names the plan that does),
`413 payload_too_large`, `422 validation_failed` (with Zod issues), `429 rate_limited`
(`Retry-After`), `500 internal`. Body: `{ error: { code, message, requestId } }`.
