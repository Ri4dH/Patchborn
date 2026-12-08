import { type Db, insertDetections, withOrg } from "@patchborn/db";
import type { DetectionEvent } from "@patchborn/shared/schemas";
import type { Tenant } from "./helpers.js";

let seq = 0;

export function detection(fingerprint: string, over: Partial<DetectionEvent> = {}): DetectionEvent {
  seq++;
  return {
    type: "detection",
    id: `det_${String(seq).padStart(6, "0")}_${Math.random().toString(36).slice(2, 8)}`,
    at: new Date(Date.now() + seq).toISOString(),
    detector: "sql_injection",
    decision: "detected",
    reason: "SQL_TOKEN_SPAN",
    severity: "critical",
    confidence: "high",
    fingerprint,
    virtualPatch: false,
    sink: "pg.Client.query",
    route: { method: "GET", template: "/users", path: "/users" },
    input: { source: "query", path: "sort", snippet: "name; DROP TABLE users" },
    operationSnippet: "SELECT id FROM users ORDER BY name; DROP TABLE users",
    appFrame: { file: "src/routes/users.ts", line: 7, column: 3, function: "getUsers" },
    appFrames: [],
    gitSha: "abc1234",
    ipHash: null,
    userIdHash: null,
    probeRunId: null,
    ...over,
  };
}

export async function ingest(db: Db, t: Tenant, events: DetectionEvent[]): Promise<void> {
  await withOrg(db, t, (tx) =>
    insertDetections(tx, {
      orgId: t.orgId,
      environmentId: t.environmentId,
      instanceId: "ins_1",
      events,
    }),
  );
}
