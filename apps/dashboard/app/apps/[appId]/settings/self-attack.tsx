"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge, Button, Card } from "@/components/ui";
import { mutate } from "@/lib/client-api";

export interface SelfAttackDto {
  environmentId: string;
  baseUrl: string | null;
  settings: { enabled: boolean; allowMutatingMethods: boolean; acknowledgedAt: string } | null;
  runs: {
    id: string;
    status: string;
    trigger: string;
    requestsSent: number;
    startedAt: string;
    error: string | null;
    report: {
      routes: number;
      routesCovered: number;
      findings: Record<string, number>;
      coverageGaps: string[];
    } | null;
  }[];
}

const STATUS: Record<
  string,
  { label: string; tone: "green" | "amber" | "blue" | "red" | "slate" }
> = {
  verifying: { label: "Checking ownership", tone: "blue" },
  running: { label: "Running", tone: "blue" },
  completed: { label: "Completed", tone: "green" },
  ownership_unverified: { label: "Ownership not proven", tone: "amber" },
  failed: { label: "Failed", tone: "red" },
};

/** Self-attack for a staging environment (docs/08): opt-in, run, reports. */
export function SelfAttack({ data }: { data: SelfAttackDto }) {
  const router = useRouter();
  const [enabled, setEnabled] = useState(data.settings?.enabled ?? false);
  const [baseUrl, setBaseUrl] = useState(data.baseUrl ?? "");
  const [mutating, setMutating] = useState(data.settings?.allowMutatingMethods ?? false);
  const [ack, setAck] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const needsAck = enabled && !data.settings?.enabled;
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      setMsg({ ok: true, text: ok });
      router.refresh();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  };
  return (
    <Card title="Self-attack (staging)">
      <div className="space-y-3 text-sm">
        <p className="text-slate-600">
          We attack your staging environment with harmless payloads to find vulnerabilities before
          attackers do. Only after your staging app proves, through its SDK, that it belongs to this
          app. Never production. At most 5 requests per second and 5,000 per run.
        </p>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          Run self-attack weekly and after each staging deploy
        </label>
        <label className="block">
          Staging base URL
          <input
            className="mt-1 w-full rounded-md border px-2 py-1"
            placeholder="https://staging.example.com"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
          />
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={mutating}
            onChange={(e) => setMutating(e.target.checked)}
          />
          Also send POST/PUT/PATCH/DELETE requests (they can change staging data)
        </label>
        {needsAck ? (
          <label className="flex items-start gap-2 rounded-md bg-amber-50 p-3 text-amber-900">
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            <span>
              I own this staging environment and agree that it receives attack traffic from us.
            </span>
          </label>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="secondary"
            onClick={() =>
              void act(
                () =>
                  mutate(`/api/environments/${data.environmentId}/self-attack`, "PATCH", {
                    enabled,
                    baseUrl: baseUrl.trim() || null,
                    allowMutatingMethods: mutating,
                    acknowledge: ack,
                  }),
                "Saved.",
              )
            }
          >
            Save
          </Button>
          {data.settings?.enabled ? (
            <Button
              onClick={() =>
                void act(
                  () =>
                    mutate(`/api/environments/${data.environmentId}/self-attack/runs`, "POST", {}),
                  "Run queued; it starts within a minute.",
                )
              }
            >
              Run now
            </Button>
          ) : null}
          {msg ? (
            <span className={msg.ok ? "text-green-700" : "text-red-700"}>{msg.text}</span>
          ) : null}
        </div>
        {data.runs.length > 0 ? (
          <ul className="space-y-2 border-t pt-3">
            {data.runs.slice(0, 5).map((r) => {
              const st = STATUS[r.status] ?? { label: r.status, tone: "slate" as const };
              const findings = r.report
                ? Object.entries(r.report.findings).map(([d, n]) => `${d.replace("_", " ")}: ${n}`)
                : [];
              return (
                <li key={r.id} className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Badge tone={st.tone}>{st.label}</Badge>
                    <span className="text-slate-500">
                      {r.startedAt.slice(0, 16).replace("T", " ")} · {r.trigger} · {r.requestsSent}{" "}
                      requests
                    </span>
                  </div>
                  {r.report ? (
                    <p>
                      {findings.length ? `Found: ${findings.join(", ")}.` : "No findings."} Reached{" "}
                      {r.report.routesCovered} of {r.report.routes} routes
                      {r.report.coverageGaps.length
                        ? ` (not reached: ${r.report.coverageGaps.slice(0, 5).join(", ")})`
                        : ""}
                      .
                    </p>
                  ) : null}
                  {r.error ? <p className="text-amber-800">{r.error}</p> : null}
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    </Card>
  );
}
