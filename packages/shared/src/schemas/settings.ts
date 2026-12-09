import { z } from "zod";
import { DETECTOR_IDS, MONITOR_ONLY_DETECTORS } from "../enums.js";
import { ModeRecord } from "./common.js";

/** Hostnames the app may call even when user-influenced; `*.example.com` allowed. */
export const AllowlistHostname = z
  .string()
  .max(253)
  .regex(/^(?:\*\.)?[a-z0-9.-]+$|^\[?[0-9a-f:.]+\]?$/i);

/**
 * Slack incoming webhook. Only Slack's own host: the worker POSTs to this URL, so any other
 * host would let a tenant make our infrastructure call arbitrary addresses (docs/09).
 */
export const SlackWebhookUrl = z
  .string()
  .max(500)
  .regex(
    /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_-]+$/,
    "must be a Slack incoming webhook URL (https://hooks.slack.com/services/…)",
  );

const Notifications = z.object({
  email: z.boolean(),
  slackWebhookUrl: SlackWebhookUrl.nullable(),
});

/** Who agreed that code is processed by the fix agent (Anthropic) and when (docs/07). */
export const AutoFixConsent = z.object({ userId: z.string(), at: z.iso.datetime() });

/** Settings fields without defaults (used for PATCH). */
const fields = {
  modes: ModeRecord.refine(
    (m) => MONITOR_ONLY_DETECTORS.every((d) => m[d] !== "block"),
    "prompt_injection is monitor-only: use off or monitor",
  ),
  /** Create a blocking virtual patch for every new incident, even in monitor mode. */
  autoShield: z.boolean(),
  autoFix: z.boolean(),
  maxConcurrentFixes: z.int().min(1).max(5),
  quietPeriodHours: z
    .int()
    .min(1)
    .max(24 * 14),
  ssrfAllowlist: z.array(AllowlistHostname).max(200),
  sampleRate: z.number().min(0).max(1),
  notifications: Notifications,
  showRawIps: z.boolean(),
  retentionDays: z.union([z.literal(7), z.literal(30), z.literal(90)]),
};

/** Per-app settings stored in `apps.settings` (docs/02 F6, docs/06). */
export const AppSettings = z.object({
  modes: fields.modes.default(Object.fromEntries(DETECTOR_IDS.map((d) => [d, "monitor"])) as never),
  autoShield: fields.autoShield.default(true),
  autoFix: fields.autoFix.default(false),
  maxConcurrentFixes: fields.maxConcurrentFixes.default(1),
  quietPeriodHours: fields.quietPeriodHours.default(24),
  ssrfAllowlist: fields.ssrfAllowlist.default([]),
  sampleRate: fields.sampleRate.default(1),
  notifications: fields.notifications.default({ email: true, slackWebhookUrl: null }),
  showRawIps: fields.showRawIps.default(false),
  retentionDays: fields.retentionDays.default(7),
  /** Set by the API when an admin accepts; required for any fix attempt. Not patchable. */
  autoFixConsent: AutoFixConsent.nullable().default(null),
});
export type AppSettings = z.infer<typeof AppSettings>;

/** Partial update accepted by `PATCH /api/apps/:appId` (no defaults applied). */
export const AppSettingsPatch = z.object(fields).partial().strict();
export type AppSettingsPatch = z.infer<typeof AppSettingsPatch>;

/** Settings with every default applied. */
export function defaultAppSettings(): AppSettings {
  return AppSettings.parse({});
}

/** Self-attack opt-in of a staging environment (docs/08 §Safety rules 3 and 5). */
export const SelfAttackSettings = z.object({
  enabled: z.boolean(),
  /** POST/PUT/PATCH/DELETE probes; off by default (they can change staging data). */
  allowMutatingMethods: z.boolean(),
  acknowledgedBy: z.string(),
  acknowledgedAt: z.iso.datetime(),
});
export type SelfAttackSettings = z.infer<typeof SelfAttackSettings>;
