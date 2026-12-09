import { z } from "zod";
import { DETECTOR_IDS, SEVERITIES } from "../enums.js";

const Count = z.int().nonnegative();
const DetectorCounts = z.object(
  Object.fromEntries(
    DETECTOR_IDS.map((d) => [d, z.object({ total: Count, blocked: Count })]),
  ) as Record<
    (typeof DETECTOR_IDS)[number],
    z.ZodObject<{ total: typeof Count; blocked: typeof Count }>
  >,
);

/** Monthly report per app (docs/02 F5, docs/10 §Monthly report). */
export const MonthlyReport = z.object({
  appId: z.string(),
  appName: z.string(),
  month: z.string().regex(/^\d{4}-\d{2}$/),
  generatedAt: z.iso.datetime(),
  /** True for the running month (numbers still change). */
  preliminary: z.boolean(),
  attacks: z.object({ total: Count, blocked: Count, byDetector: DetectorCounts }),
  incidents: z.object({ opened: Count, resolved: Count, openAtEnd: Count }),
  fixes: z.object({
    prsOpened: Count,
    prsMerged: Count,
    /** Mean hours from incident opened to resolved, for incidents resolved this month. */
    meanTimeToFixHours: z.number().nonnegative().nullable(),
  }),
  openRisks: z.array(
    z.object({
      incidentId: z.string(),
      detector: z.enum(DETECTOR_IDS),
      severity: z.enum(SEVERITIES),
      route: z.string().nullable(),
      status: z.string(),
      ageDays: Count,
      blockedByVirtualPatch: z.boolean(),
    }),
  ),
  coverage: z.array(
    z.object({
      environment: z.string(),
      instancesReporting: Count,
      /** Latest mode per detector seen from that environment's instances; null if none. */
      modes: z.record(z.string(), z.string()).nullable(),
    }),
  ),
});
export type MonthlyReport = z.infer<typeof MonthlyReport>;
