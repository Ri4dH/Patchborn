import {
  type InMemoryJobQueue,
  JOB_PAYLOADS,
  type JobPayload,
  QUEUES,
  type QueueName,
} from "@patchborn/jobs";
import type { WorkerDeps } from "./deps.js";
import { handleFixStart } from "./fix/pipeline.js";
import { handleGroup } from "./jobs/group.js";
import { handleQuietCheck, handleRetention, handleVerifyDeploy } from "./jobs/lifecycle.js";
import { handleNotify } from "./jobs/notify.js";
import { handleMonthlyReports } from "./jobs/reports.js";
import { handleOnboardingPr } from "./onboarding/handler.js";
import { handleSelfAttack } from "./selfattack/runner.js";

type Handler<Q extends QueueName> = (deps: WorkerDeps, payload: JobPayload<Q>) => Promise<unknown>;

/** Job handlers by queue. Queues without a handler yet are filled in by later milestones. */
export const HANDLERS: { [Q in QueueName]?: Handler<Q> } = {
  [QUEUES.group]: handleGroup,
  [QUEUES.notify]: handleNotify,
  [QUEUES.verifyDeploy]: handleVerifyDeploy,
  [QUEUES.onboardingPr]: handleOnboardingPr,
  [QUEUES.reportsMonthly]: handleMonthlyReports,
  [QUEUES.selfAttack]: handleSelfAttack,
  [QUEUES.quietCheck]: (deps) => handleQuietCheck(deps),
  [QUEUES.retention]: (deps) => handleRetention(deps),
  [QUEUES.fixStart]: async (deps, payload) => {
    if (!deps.fix) {
      deps.log.info("fix pipeline not configured; skipping", { incidentId: payload.incidentId });
      return { outcome: "skipped", reason: "fix pipeline not configured" };
    }
    return handleFixStart(deps, deps.fix, payload);
  },
};

/** Validates a job payload (Zod at the boundary) and runs its handler. */
export async function runJob(deps: WorkerDeps, queue: QueueName, data: unknown): Promise<unknown> {
  const handler = HANDLERS[queue] as Handler<QueueName> | undefined;
  if (!handler) {
    deps.log.warn("no handler for queue", { queue });
    return null;
  }
  return handler(deps, JOB_PAYLOADS[queue].parse(data) as JobPayload<QueueName>);
}

/**
 * Runs every queued job of an in-memory queue (tests, local single-process runs) until it is
 * empty or `maxRounds` is reached. Returns the number of jobs processed.
 */
export async function drainInMemory(
  deps: WorkerDeps,
  queue: InMemoryJobQueue,
  maxRounds = 10,
): Promise<number> {
  let n = 0;
  for (let round = 0; round < maxRounds && queue.jobs.length > 0; round++) {
    const batch = queue.jobs.splice(0, queue.jobs.length);
    for (const job of batch) {
      if (!HANDLERS[job.queue]) continue;
      await runJob(deps, job.queue, job.data);
      n++;
    }
  }
  return n;
}
