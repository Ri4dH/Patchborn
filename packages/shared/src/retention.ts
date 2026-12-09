/**
 * Data retention periods (docs/09 §Data inventory). Used by the retention job and quoted by
 * the public docs, so a change here changes both.
 */
export const RETENTION = {
  /** Managed Agents sessions (they held the repository checkout). */
  agentSessionDays: 7,
  /** Fix outputs: the agent's report and patch. */
  fixOutputDays: 30,
} as const;
