import { z } from "zod";

/**
 * Managed Agents resources the fix pipeline uses (docs/07). IDs and **pinned versions** come
 * from `ant apply` (claude-lock.json → scripts/agents-env.mjs), so prompt changes roll out
 * only when a version is bumped deliberately.
 */
export const FixAgentEnvSchema = z.object({
  FIXER_AGENT_ID: z.string().regex(/^agent_[A-Za-z0-9]+$/),
  FIXER_AGENT_VERSION: z.coerce.number().int().positive(),
  VERIFIER_AGENT_ID: z.string().regex(/^agent_[A-Za-z0-9]+$/),
  VERIFIER_AGENT_VERSION: z.coerce.number().int().positive(),
  FIX_ENVIRONMENT_ID: z.string().regex(/^env_[A-Za-z0-9]+$/),
  /** Session budget per fixer attempt, list cost in USD (docs/07 default $4). */
  FIX_BUDGET_USD: z.coerce.number().positive().max(50).default(4),
  /** Session budget for the verifier session. */
  VERIFY_BUDGET_USD: z.coerce.number().positive().max(20).default(1),
});
export type FixAgentConfig = z.infer<typeof FixAgentEnvSchema>;

/** Fix agent config, or null when the fix pipeline is not configured (no agents applied). */
export function loadFixAgentConfig(env: NodeJS.ProcessEnv): FixAgentConfig | null {
  if (!env.FIXER_AGENT_ID && !env.VERIFIER_AGENT_ID) return null;
  const r = FixAgentEnvSchema.safeParse(env);
  if (!r.success)
    throw new Error(
      `invalid fix agent config: ${r.error.issues.map((i) => i.path.join(".")).join(", ")}`,
    );
  return r.data;
}
