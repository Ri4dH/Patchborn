import { RETENTION } from "@patchborn/shared";
import { desc, eq, lt } from "drizzle-orm";
import type { Tx } from "../client.js";
import { fixAttempts, fixOutputs } from "../schema/index.js";

export type FixOutputRow = typeof fixOutputs.$inferSelect;
export type PatchStage = "produced" | "validated" | "verified";

/** Fix outputs are kept 30 days (docs/09 data inventory). */
export const FIX_OUTPUT_RETENTION_DAYS = RETENTION.fixOutputDays;

/** Stores (or replaces) the outputs of one attempt. */
export async function saveFixOutputs(
  tx: Tx,
  row: {
    fixAttemptId: string;
    orgId: string;
    incidentId: string;
    report: unknown;
    patch: string | null;
    patchStage: PatchStage | null;
  },
): Promise<void> {
  const values = { ...row, report: row.report ?? null };
  await tx
    .insert(fixOutputs)
    .values(values)
    .onConflictDoUpdate({
      target: fixOutputs.fixAttemptId,
      set: { report: values.report, patch: values.patch, patchStage: values.patchStage },
    });
}

const STAGE_RANK: Record<string, number> = { verified: 3, validated: 2, produced: 1 };

/**
 * What a human gets when the agent gave up (docs/07 §Retries): the latest analysis and the
 * best rejected patch, preferring the patch that got furthest (verified > validated >
 * produced), then the latest attempt.
 */
export async function fixSuggestion(
  tx: Tx,
  incidentId: string,
): Promise<{
  analysis: { attemptNo: number; report: unknown } | null;
  patch: { attemptNo: number; stage: string; patch: string } | null;
}> {
  const rows = await tx
    .select({
      attemptNo: fixAttempts.attemptNo,
      report: fixOutputs.report,
      patch: fixOutputs.patch,
      stage: fixOutputs.patchStage,
    })
    .from(fixOutputs)
    .innerJoin(fixAttempts, eq(fixAttempts.id, fixOutputs.fixAttemptId))
    .where(eq(fixOutputs.incidentId, incidentId))
    .orderBy(desc(fixAttempts.attemptNo));
  const withReport = rows.find((r) => r.report !== null);
  const best = rows
    .filter((r) => r.patch !== null)
    .sort(
      (a, b) =>
        (STAGE_RANK[b.stage ?? ""] ?? 0) - (STAGE_RANK[a.stage ?? ""] ?? 0) ||
        b.attemptNo - a.attemptNo,
    )[0];
  return {
    analysis: withReport ? { attemptNo: withReport.attemptNo, report: withReport.report } : null,
    patch: best
      ? { attemptNo: best.attemptNo, stage: best.stage ?? "produced", patch: best.patch as string }
      : null,
  };
}

/** Deletes outputs older than the retention period; returns the number removed. */
export async function deleteExpiredFixOutputs(tx: Tx, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - FIX_OUTPUT_RETENTION_DAYS * 86_400_000);
  const res = await tx
    .delete(fixOutputs)
    .where(lt(fixOutputs.createdAt, cutoff))
    .returning({ id: fixOutputs.fixAttemptId });
  return res.length;
}
