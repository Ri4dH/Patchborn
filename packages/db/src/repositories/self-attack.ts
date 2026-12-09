import { SelfAttackSettings as Schema, type SelfAttackSettings } from "@patchborn/shared/schemas";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Tx } from "../client.js";
import { NotFoundError } from "../errors.js";
import { bumpConfigVersion } from "../projections/index.js";
import { detections, environments, selfAttackRuns } from "../schema/index.js";

export type SelfAttackRunRow = typeof selfAttackRuns.$inferSelect;
export const ACTIVE_RUN_STATUSES = ["verifying", "running"] as const;

/** An environment's self-attack settings; null when not opted in. */
export function selfAttackSettingsOf(env: { selfAttack: unknown }): SelfAttackSettings | null {
  const r = Schema.safeParse(env.selfAttack);
  return r.success ? r.data : null;
}

/** Sets self-attack opt-in and base URL; bumps the config (probe keys appear/disappear). */
export async function setSelfAttack(
  tx: Tx,
  environmentId: string,
  settings: SelfAttackSettings | null,
  baseUrl: string | null,
): Promise<void> {
  const res = await tx
    .update(environments)
    .set({ selfAttack: settings, baseUrl })
    .where(eq(environments.id, environmentId))
    .returning({ id: environments.id });
  if (res.length === 0) throw new NotFoundError(`environment ${environmentId}`);
  await bumpConfigVersion(tx, environmentId);
}

export async function createSelfAttackRun(
  tx: Tx,
  r: { id: string; orgId: string; environmentId: string; trigger: string; nonce: string },
): Promise<SelfAttackRunRow> {
  const [row] = await tx
    .insert(selfAttackRuns)
    .values({ ...r, status: "verifying" })
    .returning();
  return row as SelfAttackRunRow;
}

/**
 * Ownership handshake (docs/08): the target's SDK reported `probe_seen` for this run. Only
 * counts for the run's own environment (the token's) and nonce, while it is verifying.
 */
export async function markProbeSeen(
  tx: Tx,
  environmentId: string,
  runId: string,
  nonce: string,
  now: Date,
): Promise<boolean> {
  const res = await tx
    .update(selfAttackRuns)
    .set({ verifiedAt: now })
    .where(
      and(
        eq(selfAttackRuns.id, runId),
        eq(selfAttackRuns.environmentId, environmentId),
        eq(selfAttackRuns.nonce, nonce),
        eq(selfAttackRuns.status, "verifying"),
      ),
    )
    .returning({ id: selfAttackRuns.id });
  return res.length > 0;
}

export async function getSelfAttackRun(tx: Tx, id: string): Promise<SelfAttackRunRow> {
  const [row] = await tx.select().from(selfAttackRuns).where(eq(selfAttackRuns.id, id));
  if (!row) throw new NotFoundError(`self-attack run ${id}`);
  return row;
}

export async function updateSelfAttackRun(
  tx: Tx,
  id: string,
  patch: Partial<
    Pick<SelfAttackRunRow, "status" | "requestsSent" | "report" | "error" | "finishedAt">
  >,
): Promise<void> {
  await tx.update(selfAttackRuns).set(patch).where(eq(selfAttackRuns.id, id));
}

export async function listSelfAttackRuns(
  tx: Tx,
  environmentId: string,
  limit = 20,
): Promise<SelfAttackRunRow[]> {
  return tx
    .select()
    .from(selfAttackRuns)
    .where(eq(selfAttackRuns.environmentId, environmentId))
    .orderBy(desc(selfAttackRuns.startedAt))
    .limit(limit);
}

/** The environment's run in progress, if any (one run at a time, docs/08 rule 4). */
export async function activeSelfAttackRun(
  tx: Tx,
  environmentId: string,
): Promise<SelfAttackRunRow | null> {
  const [row] = await tx
    .select()
    .from(selfAttackRuns)
    .where(
      and(
        eq(selfAttackRuns.environmentId, environmentId),
        inArray(selfAttackRuns.status, [...ACTIVE_RUN_STATUSES]),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** Detections a run produced (tagged with its id by the SDK), by detector and route. */
export async function selfAttackFindings(
  tx: Tx,
  runId: string,
): Promise<{ detector: string; route: string | null; count: number }[]> {
  return tx
    .select({
      detector: detections.detector,
      route: sql<string | null>`${detections.route}->>'template'`,
      count: sql<number>`count(*)::int`,
    })
    .from(detections)
    .where(eq(detections.probeRunId, runId))
    .groupBy(detections.detector, sql`${detections.route}->>'template'`);
}

/** Last run start of an environment (deploy-triggered runs are debounced to 6 h). */
export async function lastSelfAttackStart(tx: Tx, environmentId: string): Promise<Date | null> {
  const [r] = await tx
    .select({ at: selfAttackRuns.startedAt })
    .from(selfAttackRuns)
    .where(eq(selfAttackRuns.environmentId, environmentId))
    .orderBy(desc(selfAttackRuns.startedAt))
    .limit(1);
  return r?.at ?? null;
}
