import type { IncidentStatus, Mode, Severity } from "@patchborn/shared";
import Link from "next/link";
import { Badge, Card, Empty } from "@/components/ui";
import { blockSuggestion, modeLabel, SEVERITY_TONE, timeAgo } from "@/lib/copy";
import { apiGet } from "@/lib/server-api";
import type { AppDto, EnvironmentDto, IncidentDto, InstanceDto } from "@/lib/types";

const ONLINE_MS = 3 * 60_000;

export default async function OverviewPage({ params }: { params: Promise<{ appId: string }> }) {
  const { appId } = await params;
  const [detail, { instances }, { incidents }] = await Promise.all([
    apiGet<{
      app: AppDto;
      environments: EnvironmentDto[];
      incidentCounts: { status: IncidentStatus; severity: Severity; n: number }[];
      settings: { modes: Record<string, string> };
    }>(`/api/apps/${appId}`),
    apiGet<{ instances: InstanceDto[] }>(`/api/apps/${appId}/instances`),
    apiGet<{ incidents: IncidentDto[] }>(`/api/apps/${appId}/incidents`),
  ]);
  const now = Date.now();
  const blocked = (days: number) =>
    incidents
      .filter((i) => now - new Date(i.lastSeen).getTime() < days * 86_400_000)
      .reduce((n, i) => n + i.blockedCount, 0);
  const open = detail.incidentCounts.filter(
    (c) => c.status !== "resolved" && c.status !== "ignored",
  );
  const suggestion = blockSuggestion(detail.app.createdAt, detail.settings.modes);
  return (
    <div className="space-y-6">
      {suggestion ? (
        <p className="rounded-md bg-blue-50 p-3 text-sm text-blue-900">
          {suggestion}{" "}
          <Link className="underline" href={`/apps/${appId}/settings`}>
            Open settings
          </Link>
        </p>
      ) : null}
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">{detail.app.name}</h1>
        <nav className="flex gap-4 text-sm">
          <Link href={`/apps/${appId}/incidents`} className="text-brand">
            Incidents
          </Link>
          <Link href={`/apps/${appId}/setup`} className="text-brand">
            Setup
          </Link>
          <Link href={`/apps/${appId}/settings`} className="text-brand">
            Settings
          </Link>
          <Link
            href={`/apps/${appId}/reports/${new Date().toISOString().slice(0, 7)}`}
            className="text-brand"
          >
            Monthly report
          </Link>
        </nav>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {detail.environments.map((env) => {
          const live = instances.filter(
            (i) =>
              i.environmentId === env.id && now - new Date(i.lastHeartbeatAt).getTime() < ONLINE_MS,
          );
          const mode = (live[0]?.mode.sql_injection ?? "monitor") as Mode;
          return (
            <Card key={env.id} title={env.name}>
              {live.length > 0 ? (
                <p>
                  <Badge tone="green">Protected ({modeLabel(mode).toLowerCase()})</Badge>
                </p>
              ) : (
                <p>
                  <Badge tone="slate">Waiting for the first heartbeat</Badge>
                </p>
              )}
              <p className="mt-2 text-sm text-slate-600">
                {live.length} instance{live.length === 1 ? "" : "s"} reporting
              </p>
              {live[0] ? (
                <p className="text-xs text-slate-500">
                  Node {live[0].nodeVersion} · SDK {live[0].sdkVersion} · commit{" "}
                  {live[0].gitSha.slice(0, 7)} · {timeAgo(live[0].lastHeartbeatAt)}
                </p>
              ) : null}
            </Card>
          );
        })}
        <Card title="Attacks blocked">
          <p className="text-3xl font-semibold">{blocked(7)}</p>
          <p className="text-sm text-slate-600">last 7 days · {blocked(30)} in 30 days</p>
        </Card>
      </div>
      <Card title="Open incidents">
        {open.length === 0 ? (
          <Empty>No open incidents. Patchborn is watching.</Empty>
        ) : (
          <div className="flex flex-wrap gap-2">
            {(["critical", "high", "medium", "low"] as Severity[]).map((s) => {
              const n = open.filter((c) => c.severity === s).reduce((a, c) => a + c.n, 0);
              return n > 0 ? (
                <Badge key={s} tone={SEVERITY_TONE[s]}>
                  {n} {s}
                </Badge>
              ) : null;
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
