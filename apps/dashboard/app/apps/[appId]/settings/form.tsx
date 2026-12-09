"use client";

import {
  DETECTOR_IDS,
  type DetectorId,
  MONITOR_ONLY_DETECTORS,
  RETENTION,
} from "@patchborn/shared";
import type { AppSettings, AppSettingsPatch } from "@patchborn/shared/schemas";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Card } from "@/components/ui";
import { mutate } from "@/lib/client-api";
import { DETECTOR_COPY } from "@/lib/copy";

const MODE_LABEL = { off: "Off", monitor: "Watch only", block: "Block" } as const;

/** Edits an app's settings; sends only what changed (PATCH /api/apps/:appId). */
export function SettingsForm({ appId, initial }: { appId: string; initial: AppSettings }) {
  const router = useRouter();
  const [s, setS] = useState(initial);
  const [consent, setConsent] = useState(false);
  const [allowlist, setAllowlist] = useState(initial.ssrfAllowlist.join("\n"));
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const set = <K extends keyof AppSettings>(k: K, v: AppSettings[K]) => setS({ ...s, [k]: v });
  const needsConsent = s.autoFix && !initial.autoFixConsent;

  async function save() {
    const next = { ...s, ssrfAllowlist: allowlist.split(/\s+/).filter(Boolean) };
    const patch: AppSettingsPatch = {};
    for (const k of Object.keys(next) as (keyof AppSettings)[]) {
      if (k === "autoFixConsent") continue;
      if (JSON.stringify(next[k]) !== JSON.stringify(initial[k]))
        (patch as Record<string, unknown>)[k] = next[k];
    }
    try {
      await mutate(`/api/apps/${appId}`, "PATCH", {
        settings: patch,
        ...(needsConsent && consent ? { autoFixConsent: true } : {}),
      });
      setStatus({ ok: true, text: "Saved. Running instances pick this up within 60 seconds." });
      router.refresh();
    } catch (e) {
      setStatus({ ok: false, text: (e as Error).message });
    }
  }

  return (
    <form
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Card title="Protection">
        <div className="space-y-3 text-sm">
          {DETECTOR_IDS.map((d: DetectorId) => (
            <label key={d} className="flex items-center justify-between gap-4">
              <span>{DETECTOR_COPY[d].name}</span>
              <select
                className="rounded-md border px-2 py-1"
                value={s.modes[d]}
                onChange={(e) =>
                  set("modes", { ...s.modes, [d]: e.target.value as "off" | "monitor" | "block" })
                }
              >
                {(MONITOR_ONLY_DETECTORS.includes(d)
                  ? (["off", "monitor"] as const)
                  : (["off", "monitor", "block"] as const)
                ).map((m) => (
                  <option key={m} value={m}>
                    {MODE_LABEL[m]}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={s.autoShield}
              onChange={(e) => set("autoShield", e.target.checked)}
            />
            Auto-shield: block the exact code path of every new incident, even in watch-only mode
          </label>
          <label className="block">
            SSRF allowlist (hosts your app may call even with user input; one per line,{" "}
            <code>*.example.com</code> allowed)
            <textarea
              className="mt-1 w-full rounded-md border p-2 font-mono text-xs"
              rows={3}
              value={allowlist}
              onChange={(e) => setAllowlist(e.target.value)}
            />
          </label>
        </div>
      </Card>
      <Card title="Fixes">
        <div className="space-y-3 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={s.autoFix}
              onChange={(e) => set("autoFix", e.target.checked)}
            />
            Auto-fix: open a pull request with a fix and a replay test for each new incident
          </label>
          {needsConsent ? (
            <label className="flex items-start gap-2 rounded-md bg-amber-50 p-3 text-amber-900">
              <input
                type="checkbox"
                required
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
              />
              <span>
                I agree that, for each incident, the code of the affected files is read by the fix
                agent (Anthropic) with a read-only token, and that agent sessions are deleted within{" "}
                {RETENTION.agentSessionDays} days. We never merge or deploy.
              </span>
            </label>
          ) : initial.autoFixConsent ? (
            <p className="text-slate-500">
              Consent given {initial.autoFixConsent.at.slice(0, 10)}.
            </p>
          ) : null}
          <label className="flex items-center gap-2">
            Fixes running at once
            <input
              type="number"
              min={1}
              max={5}
              className="w-16 rounded-md border px-2 py-1"
              value={s.maxConcurrentFixes}
              onChange={(e) => set("maxConcurrentFixes", Number(e.target.value))}
            />
          </label>
          <label className="flex items-center gap-2">
            Quiet period before an incident counts as resolved (hours)
            <input
              type="number"
              min={1}
              max={336}
              className="w-20 rounded-md border px-2 py-1"
              value={s.quietPeriodHours}
              onChange={(e) => set("quietPeriodHours", Number(e.target.value))}
            />
          </label>
        </div>
      </Card>
      <Card title="Notifications and data">
        <div className="space-y-3 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={s.notifications.email}
              onChange={(e) =>
                set("notifications", { ...s.notifications, email: e.target.checked })
              }
            />
            Email owners and admins
          </label>
          <label className="block">
            Slack incoming webhook (Team plan)
            <input
              className="mt-1 w-full rounded-md border px-2 py-1 font-mono text-xs"
              placeholder="https://hooks.slack.com/services/…"
              value={s.notifications.slackWebhookUrl ?? ""}
              onChange={(e) =>
                set("notifications", {
                  ...s.notifications,
                  slackWebhookUrl: e.target.value.trim() || null,
                })
              }
            />
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={s.showRawIps}
              onChange={(e) => set("showRawIps", e.target.checked)}
            />
            Show raw client IPs (otherwise hashed)
          </label>
          <label className="flex items-center gap-2">
            Keep detections for
            <select
              className="rounded-md border px-2 py-1"
              value={s.retentionDays}
              onChange={(e) => set("retentionDays", Number(e.target.value) as 7 | 30 | 90)}
            >
              {([7, 30, 90] as const).map((d) => (
                <option key={d} value={d}>
                  {d} days
                </option>
              ))}
            </select>
          </label>
        </div>
      </Card>
      <div className="flex items-center gap-3">
        <Button type="submit">Save</Button>
        {status ? (
          <span className={status.ok ? "text-sm text-green-700" : "text-sm text-red-700"}>
            {status.text}
          </span>
        ) : null}
      </div>
    </form>
  );
}
