import { PgBoss } from "pg-boss";
import { z } from "zod";

/** Queue names (docs/06 §Worker jobs). */
export const QUEUES = {
  group: "detections.group",
  notify: "notify",
  fixStart: "fix.start",
  verifyDeploy: "fix.verify-deploy",
  quietCheck: "incident.quiet-check",
  onboardingPr: "onboarding.pr",
  selfAttack: "selfattack.run",
  reportsMonthly: "reports.monthly",
  retention: "retention",
} as const;
export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

const Id = z.string().min(1).max(64);

/** Payload schema per queue; workers validate every job they receive. */
export const JOB_PAYLOADS = {
  [QUEUES.group]: z.object({ orgId: Id, environmentId: Id }),
  [QUEUES.notify]: z.object({
    orgId: Id,
    incidentId: Id,
    kind: z.enum(["incident_opened", "fix_proposed", "needs_human", "incident_resolved"]),
  }),
  [QUEUES.fixStart]: z.object({ orgId: Id, incidentId: Id, manual: z.boolean().default(false) }),
  [QUEUES.verifyDeploy]: z.object({
    orgId: Id,
    environmentId: Id,
    instanceId: Id,
    gitSha: z.string().regex(/^[0-9a-f]{7,64}$/),
  }),
  [QUEUES.quietCheck]: z.object({}).default({}),
  [QUEUES.onboardingPr]: z.object({ orgId: Id, appId: Id, userId: Id }),
  /** One environment's run, or (no environmentId) the weekly sweep over all opted-in ones. */
  [QUEUES.selfAttack]: z
    .object({
      orgId: Id.optional(),
      environmentId: Id.optional(),
      trigger: z.enum(["manual", "schedule", "deploy"]).default("schedule"),
    })
    .default({ trigger: "schedule" }),
  [QUEUES.reportsMonthly]: z
    .object({
      month: z
        .string()
        .regex(/^\d{4}-\d{2}$/)
        .optional(),
    })
    .default({}),
  [QUEUES.retention]: z.object({}).default({}),
} as const satisfies Record<QueueName, z.ZodType>;

export type JobPayload<Q extends QueueName> = z.infer<(typeof JOB_PAYLOADS)[Q]>;

export interface SendOptions {
  /** Collapses duplicates still queued (pg-boss `stately` policy per key). */
  singletonKey?: string;
  startAfterSec?: number;
}

/** What producers need from the job system. */
export interface JobQueue {
  send<Q extends QueueName>(queue: Q, data: JobPayload<Q>, opts?: SendOptions): Promise<void>;
}

/**
 * Singleton key a send gets when the caller passes none. `stately` queues keep one queued job
 * per key, so a per-entity queue without a key would collapse every entity into one job
 * (a burst of incidents would get a single fix attempt).
 */
export function defaultSingletonKey<Q extends QueueName>(
  queue: Q,
  data: JobPayload<Q>,
): string | undefined {
  if (queue === QUEUES.fixStart) return (data as JobPayload<typeof QUEUES.fixStart>).incidentId;
  return undefined;
}

/**
 * pg-boss queue options. Fix attempts and self-attack runs are singletons per key and are
 * never retried by the queue: a retry would start another paid agent session or resend
 * attack traffic; their handlers decide retries themselves (docs/07, docs/08).
 */
export function queueOptions(name: QueueName): {
  policy: "stately" | "standard";
  retryLimit: number;
  retryBackoff?: boolean;
  expireInSeconds?: number;
} {
  if (name === QUEUES.fixStart)
    return { policy: "stately", retryLimit: 0, expireInSeconds: 3 * 3600 };
  if (name === QUEUES.selfAttack)
    return { policy: "stately", retryLimit: 0, expireInSeconds: 3600 };
  const stately = name === QUEUES.group || name === QUEUES.verifyDeploy;
  return { policy: stately ? "stately" : "standard", retryLimit: 3, retryBackoff: true };
}

/** In-memory queue for tests and single-process local runs. */
export class InMemoryJobQueue implements JobQueue {
  readonly jobs: { queue: QueueName; data: unknown; singletonKey?: string }[] = [];

  async send<Q extends QueueName>(
    queue: Q,
    data: JobPayload<Q>,
    opts?: SendOptions,
  ): Promise<void> {
    JOB_PAYLOADS[queue].parse(data);
    const singletonKey = opts?.singletonKey ?? defaultSingletonKey(queue, data);
    if (singletonKey && this.jobs.some((j) => j.queue === queue && j.singletonKey === singletonKey))
      return;
    this.jobs.push({
      queue,
      data,
      ...(singletonKey ? { singletonKey } : {}),
    });
  }

  /** Removes and returns queued jobs of one queue (tests drive workers with this). */
  take<Q extends QueueName>(queue: Q): JobPayload<Q>[] {
    const out: JobPayload<Q>[] = [];
    for (let i = this.jobs.length - 1; i >= 0; i--) {
      const j = this.jobs[i];
      if (j?.queue === queue) {
        out.unshift(j.data as JobPayload<Q>);
        this.jobs.splice(i, 1);
      }
    }
    return out;
  }
}

/** pg-boss backed queue (jobs live in Postgres; no Redis to operate, docs/03). */
export class PgBossJobQueue implements JobQueue {
  private constructor(readonly boss: PgBoss) {}

  /** Starts pg-boss and creates every queue (idempotent). */
  static async start(connectionString: string): Promise<PgBossJobQueue> {
    const boss = new PgBoss(connectionString);
    boss.on("error", (err) => console.error("pg-boss error", err));
    await boss.start();
    for (const name of Object.values(QUEUES)) {
      await boss.createQueue(name, {
        ...queueOptions(name),
      });
    }
    return new PgBossJobQueue(boss);
  }

  async send<Q extends QueueName>(
    queue: Q,
    data: JobPayload<Q>,
    opts?: SendOptions,
  ): Promise<void> {
    const parsed = JOB_PAYLOADS[queue].parse(data) as JobPayload<Q>;
    const singletonKey = opts?.singletonKey ?? defaultSingletonKey(queue, parsed);
    await this.boss.send(queue, parsed as object, {
      ...(singletonKey ? { singletonKey } : {}),
      ...(opts?.startAfterSec ? { startAfter: opts.startAfterSec } : {}),
    });
  }

  async stop(): Promise<void> {
    await this.boss.stop({ graceful: true });
  }
}
