import {
  getAppSettings,
  getEnvironment,
  insertDetections,
  listActiveVirtualPatches,
  markProbeSeen,
  selfAttackSettingsOf,
  system,
  touchSdkToken,
  upsertInstance,
  upsertRoutes,
  withOrg,
  withSystem,
} from "@patchborn/db";
import { QUEUES } from "@patchborn/jobs";
import {
  deriveProbeKey,
  PROBE_KID,
  redact,
  redactInputSnippet,
  redactOperationSnippet,
  truncate,
} from "@patchborn/shared";
import {
  type DetectionEvent,
  EventBatchEnvelope,
  type EventBatchResponse,
  HeartbeatRequest,
  type ProbeSeenEvent,
  SdkEvent,
} from "@patchborn/shared/schemas";
import type { FastifyInstance } from "fastify";
import type { ApiDeps } from "../app.js";
import { ApiError } from "../errors.js";
import { RateLimiter } from "../rate-limit.js";
import { buildSdkConfig } from "../sdk-config.js";

/** Server-side re-redaction (defense in depth, docs/03 §Incident flow, docs/09 T4). */
export function reRedact(e: DetectionEvent): DetectionEvent {
  return {
    ...e,
    route: { ...e.route, path: truncate(redact(e.route.path.slice(0, 4096)), 200) },
    input: { ...e.input, snippet: redactInputSnippet(e.input.snippet) },
    operationSnippet: redactOperationSnippet(e.operationSnippet),
  };
}

/** SDK endpoints: POST /v1/sdk/heartbeat and POST /v1/sdk/events (docs/06, docs/10). */
export function registerSdkRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const heartbeatLimit = new RateLimiter(2, 60_000, deps.now);
  const eventsLimit = new RateLimiter(60, 60_000, deps.now);
  let killSwitch = { value: false, until: 0 };

  async function globalKillSwitch(): Promise<boolean> {
    const t = deps.now();
    if (killSwitch.until > t) return killSwitch.value;
    const value = await withSystem(deps.db, (tx) => system.getGlobalKillSwitch(tx));
    killSwitch = { value, until: t + 1_000 }; // the kill switch must reach SDKs within 60 s
    return value;
  }

  app.post("/v1/sdk/heartbeat", async (req, reply) => {
    const p = await deps.sdkAuth.authenticate(req);
    const hb = HeartbeatRequest.parse(req.body);
    const wait = heartbeatLimit.hit(`${p.tokenId}:${hb.instanceId}`);
    if (wait > 0) throw new ApiError("rate_limited", "heartbeat rate limit", wait);

    const data = await withOrg(deps.db, { orgId: p.orgId }, async (tx) => {
      await upsertInstance(tx, {
        orgId: p.orgId,
        environmentId: p.environmentId,
        heartbeat: hb,
        now: new Date(deps.now()),
      });
      if (hb.routes?.length)
        await upsertRoutes(tx, {
          orgId: p.orgId,
          environmentId: p.environmentId,
          routes: hb.routes,
        });
      await touchSdkToken(tx, p.tokenId);
      const env = await getEnvironment(tx, p.environmentId);
      const settings = await getAppSettings(tx, p.appId);
      const vps = await listActiveVirtualPatches(tx, p.environmentId);
      const selfAttack = env.name === "staging" && env.baseUrl ? selfAttackSettingsOf(env) : null;
      return {
        version: env.configVersion,
        settings,
        vps: vps.map((v) => v.fingerprint),
        selfAttack: selfAttack?.enabled === true,
      };
    });

    if (hb.gitSha !== "unknown") {
      await deps.jobs.send(
        QUEUES.verifyDeploy,
        {
          orgId: p.orgId,
          environmentId: p.environmentId,
          instanceId: hb.instanceId,
          gitSha: hb.gitSha,
        },
        { singletonKey: `${p.environmentId}:${hb.gitSha}` },
      );
      // docs/08 §Scheduling: self-attack staging after each new deployment (runner debounces 6 h)
      if (data.selfAttack) {
        await deps.jobs.send(
          QUEUES.selfAttack,
          { orgId: p.orgId, environmentId: p.environmentId, trigger: "deploy" },
          { singletonKey: `selfattack:${p.environmentId}:${hb.gitSha}` },
        );
      }
    }

    const etag = `"${data.version}"`;
    void reply.header("etag", etag);
    if (req.headers["if-none-match"] === etag) return reply.status(304).send();
    const config = buildSdkConfig(
      {
        version: data.version,
        appId: p.appId,
        environmentId: p.environmentId,
        orgId: p.orgId,
        settings: data.settings,
        virtualPatches: data.vps,
        globalKillSwitch: await globalKillSwitch(),
        now: new Date(deps.now()),
        ...(data.selfAttack && deps.env.probeKeySecret
          ? {
              probeKeys: [
                { kid: PROBE_KID, key: deriveProbeKey(deps.env.probeKeySecret, p.environmentId) },
              ],
            }
          : {}),
      },
      deps.env.ipSaltSecret,
    );
    return reply.status(200).send(await deps.signer.sign(config));
  });

  app.post("/v1/sdk/events", async (req, reply) => {
    const p = await deps.sdkAuth.authenticate(req);
    const wait = eventsLimit.hit(p.tokenId);
    if (wait > 0) throw new ApiError("rate_limited", "events rate limit", wait);
    const envelope = EventBatchEnvelope.parse(req.body);

    const detections: DetectionEvent[] = [];
    const rejected: EventBatchResponse["rejected"] = [];
    const probes: ProbeSeenEvent[] = [];
    for (const raw of envelope.events) {
      const parsed = SdkEvent.safeParse(raw);
      if (!parsed.success) {
        const id = (raw as { id?: unknown } | null)?.id;
        rejected.push({
          id: typeof id === "string" ? id.slice(0, 64) : "?",
          error: parsed.error.issues[0]?.message ?? "invalid event",
        });
        continue;
      }
      if (parsed.data.type === "detection") detections.push(reRedact(parsed.data));
      else probes.push(parsed.data); // probe_seen: ownership handshake (docs/08)
    }
    if (probes.length > 0) {
      await withOrg(deps.db, { orgId: p.orgId }, async (tx) => {
        for (const pr of probes)
          await markProbeSeen(tx, p.environmentId, pr.runId, pr.nonce, new Date(deps.now()));
      });
    }

    const inserted = await withOrg(deps.db, { orgId: p.orgId }, (tx) =>
      insertDetections(tx, {
        orgId: p.orgId,
        environmentId: p.environmentId,
        instanceId: envelope.instanceId,
        events: detections,
      }),
    );
    if (inserted.length > 0) {
      await deps.jobs.send(
        QUEUES.group,
        { orgId: p.orgId, environmentId: p.environmentId },
        { singletonKey: p.environmentId },
      );
    }
    const body: EventBatchResponse = { accepted: detections.length + probes.length, rejected };
    return reply.status(202).send(body);
  });
}
