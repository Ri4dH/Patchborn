import { setTimeout as sleep } from "node:timers/promises";
import {
  activeSelfAttackRun,
  createSelfAttackRun,
  getEnvironment,
  getOrgBilling,
  getSelfAttackRun,
  lastSelfAttackStart,
  listRoutes,
  selfAttackFindings,
  selfAttackSettingsOf,
  system,
  updateSelfAttackRun,
  withOrg,
  withSystem,
} from "@patchborn/db";
import { type JobPayload, QUEUES } from "@patchborn/jobs";
import {
  BRAND,
  deriveProbeKey,
  limitsFor,
  newId,
  newProbeNonce,
  PROBE_HEADER,
  signProbe,
} from "@patchborn/shared";
import type { WorkerDeps } from "../deps.js";
import { probeRequest } from "./http.js";
import { buildPlan } from "./plan.js";
import { resolveTarget, UnsafeTargetError } from "./target.js";

/** docs/08 §Safety rules and §Ownership handshake. */
export const SELF_ATTACK_LIMITS = {
  requestsPerSecond: 5,
  maxRequests: 5000,
  handshakeTimeoutMs: 30_000,
  deployDebounceMs: 6 * 3600_000,
} as const;

/** Tunables (tests shorten the waits; production uses the defaults). */
export interface SelfAttackOptions {
  probeKeySecret: string;
  /** Development only: allow loopback/private targets (refused in production). */
  allowInternalTargets?: boolean;
  handshakeTimeoutMs?: number;
  pollMs?: number;
  /** Delay between requests (≥ 200 ms = 5 req/s). */
  intervalMs?: number;
  /** Wait after the last request for SDK detections to arrive. */
  settleMs?: number;
}

export type SelfAttackResult =
  | { outcome: "skipped"; reason: string }
  | { outcome: "swept"; queued: number }
  | {
      outcome: "ownership_unverified" | "completed" | "failed";
      runId: string;
      requestsSent: number;
    };

/** `selfattack.run` (docs/08): weekly sweep, or one run against one staging environment. */
export async function handleSelfAttack(
  deps: WorkerDeps,
  job: JobPayload<typeof QUEUES.selfAttack>,
): Promise<SelfAttackResult> {
  const opts = deps.selfAttack;
  if (!opts) return { outcome: "skipped", reason: "self-attack not configured (PROBE_KEY_SECRET)" };
  if (!job.orgId || !job.environmentId) {
    const envs = await withSystem(deps.db, (tx) => system.selfAttackEnvironments(tx));
    const week = deps.now().toISOString().slice(0, 10);
    for (const e of envs) {
      await deps.jobs.send(
        QUEUES.selfAttack,
        { ...e, trigger: "schedule" },
        { singletonKey: `selfattack:${e.environmentId}:${week}` },
      );
    }
    return { outcome: "swept", queued: envs.length };
  }
  const scope = { orgId: job.orgId };
  const envId = job.environmentId;
  const pre = await withOrg(deps.db, scope, async (tx) => {
    const env = await getEnvironment(tx, envId);
    const settings = selfAttackSettingsOf(env);
    if (env.name !== "staging" || !env.baseUrl || !settings?.enabled)
      return "not an opted-in staging environment";
    if (
      !limitsFor(
        (await getOrgBilling(tx, job.orgId as string, deps.now())).plan,
        deps.billingEnabled === true,
      ).selfAttack
    )
      return "plan does not include self-attack";
    if (await activeSelfAttackRun(tx, envId)) return "a run is already in progress";
    const last = await lastSelfAttackStart(tx, envId);
    if (
      job.trigger === "deploy" &&
      last &&
      deps.now().getTime() - last.getTime() < SELF_ATTACK_LIMITS.deployDebounceMs
    )
      return "debounced (ran within 6 hours)";
    return { baseUrl: env.baseUrl, settings, routes: await listRoutes(tx, [envId]) };
  });
  if (typeof pre === "string") return { outcome: "skipped", reason: pre };

  const runId = newId("prb");
  const nonce = newProbeNonce();
  await withOrg(deps.db, scope, (tx) =>
    createSelfAttackRun(tx, {
      id: runId,
      orgId: job.orgId as string,
      environmentId: envId,
      trigger: job.trigger,
      nonce,
    }),
  );
  const finish = (
    status: "ownership_unverified" | "completed" | "failed",
    requestsSent: number,
    extra: { report?: unknown; error?: string } = {},
  ) =>
    withOrg(deps.db, scope, (tx) =>
      updateSelfAttackRun(tx, runId, { status, requestsSent, finishedAt: deps.now(), ...extra }),
    ).then(() => ({ outcome: status, runId, requestsSent }));

  try {
    const target = await resolveTarget(pre.baseUrl, opts.allowInternalTargets === true);
    const headers = {
      [PROBE_HEADER]: signProbe(deriveProbeKey(opts.probeKeySecret, envId), runId, nonce),
      "user-agent": `${BRAND.name}-self-attack`,
    };
    // handshake: no attack traffic until the target's SDK proves it belongs to this app. The
    // probe is re-sent every 5 s: an SDK picks up new probe keys with its next config fetch.
    const deadline =
      Date.now() + (opts.handshakeTimeoutMs ?? SELF_ATTACK_LIMITS.handshakeTimeoutMs);
    let verified = false;
    let handshakes = 0;
    let lastProbe = 0;
    while (Date.now() < deadline) {
      if (Date.now() - lastProbe >= 5000) {
        await probeRequest(target, { method: "GET", path: target.base.pathname || "/" }, headers);
        handshakes++;
        lastProbe = Date.now();
      }
      verified =
        (await withOrg(deps.db, scope, (tx) => getSelfAttackRun(tx, runId))).verifiedAt !== null;
      if (verified) break;
      await sleep(opts.pollMs ?? 1000);
    }
    if (!verified)
      return await finish("ownership_unverified", handshakes, {
        error:
          "the target did not report the probe in time (is the SDK running with this environment's token?)",
      });

    await withOrg(deps.db, scope, (tx) => updateSelfAttackRun(tx, runId, { status: "running" }));
    const plan = buildPlan(
      pre.routes.map((r) => ({ method: r.method, template: r.template, paramNames: r.paramNames })),
      {
        allowMutatingMethods: pre.settings.allowMutatingMethods,
        maxRequests: SELF_ATTACK_LIMITS.maxRequests,
      },
    );
    const interval = Math.max(opts.intervalMs ?? 1000 / SELF_ATTACK_LIMITS.requestsPerSecond, 0);
    const covered = new Set<string>();
    let sent = handshakes;
    for (const e of plan) {
      const res = await probeRequest(target, e, headers);
      sent++;
      if (res.status !== 0 && res.status !== 404 && res.status !== 405)
        covered.add(`${e.method} ${e.route}`);
      if (interval > 0) await sleep(interval);
    }
    await sleep(opts.settleMs ?? 15_000);
    const findings = await withOrg(deps.db, scope, (tx) => selfAttackFindings(tx, runId));
    const routes = [
      ...new Set(pre.routes.map((r) => `${r.method.toUpperCase()} ${r.template}`)),
    ].sort();
    const findingsByDetector: Record<string, number> = {};
    for (const f of findings)
      findingsByDetector[f.detector] = (findingsByDetector[f.detector] ?? 0) + f.count;
    const report = {
      requestsSent: sent,
      planned: plan.length,
      routes: routes.length,
      routesCovered: routes.filter((r) => covered.has(r)).length,
      coverageGaps: routes.filter((r) => !covered.has(r)),
      findings: findingsByDetector,
      findingRoutes: findings.map((f) => ({
        detector: f.detector,
        route: f.route,
        count: f.count,
      })),
    };
    deps.log.info("self-attack completed", {
      runId,
      environmentId: envId,
      requests: sent,
      findings: findings.length,
    });
    return await finish("completed", sent, { report });
  } catch (err) {
    const msg =
      err instanceof UnsafeTargetError
        ? `unsafe target: ${err.message}`
        : err instanceof Error
          ? err.message
          : String(err);
    return await finish("failed", 0, { error: msg.slice(0, 500) });
  }
}
