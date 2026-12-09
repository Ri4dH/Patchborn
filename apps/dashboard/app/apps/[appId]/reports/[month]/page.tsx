import type { DetectorId } from "@patchborn/shared";
import type { MonthlyReport } from "@patchborn/shared/schemas";
import Link from "next/link";
import { Badge, Card } from "@/components/ui";
import { DETECTOR_COPY } from "@/lib/copy";
import { apiTry } from "@/lib/server-api";

const pct = (part: number, total: number) =>
  total === 0 ? "–" : `${Math.round((part / total) * 100)}%`;

function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}

/** Monthly report (docs/02 F5): web view + PDF download. */
export default async function ReportPage({
  params,
}: {
  params: Promise<{ appId: string; month: string }>;
}) {
  const { appId, month } = await params;
  const res = await apiTry<MonthlyReport>(`/api/apps/${appId}/reports/${month}`);
  if (!res.ok) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold">Monthly report</h1>
        <p className="text-slate-700">{res.message}</p>
        {res.status === 402 ? (
          <Link className="text-brand underline" href="/billing">
            See plans
          </Link>
        ) : null}
      </div>
    );
  }
  const r = res.data;
  const thisMonth = new Date().toISOString().slice(0, 7);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">
          {r.appName} — {r.month}
        </h1>
        {r.preliminary ? (
          <Badge tone="amber">Month in progress</Badge>
        ) : (
          <Badge tone="green">Final</Badge>
        )}
        <a className="text-brand underline" href={`/api/apps/${appId}/reports/${month}?format=pdf`}>
          Download PDF
        </a>
        <Link
          className="text-sm text-slate-600"
          href={`/apps/${appId}/reports/${shiftMonth(month, -1)}`}
        >
          ← Previous month
        </Link>
        {month < thisMonth ? (
          <Link
            className="text-sm text-slate-600"
            href={`/apps/${appId}/reports/${shiftMonth(month, 1)}`}
          >
            Next month →
          </Link>
        ) : null}
      </div>
      <p className="text-slate-700">
        {r.attacks.total} attack attempts reached dangerous calls; {r.attacks.blocked} were blocked
        ({pct(r.attacks.blocked, r.attacks.total)}). {r.incidents.opened} incidents opened,{" "}
        {r.incidents.resolved} resolved, {r.incidents.openAtEnd} open at the end of the month.
      </p>
      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Attacks by class">
          <table className="w-full text-sm">
            <tbody>
              {(
                Object.entries(r.attacks.byDetector) as [
                  DetectorId,
                  { total: number; blocked: number },
                ][]
              ).map(([d, c]) => (
                <tr key={d}>
                  <td className="py-1">{DETECTOR_COPY[d].name}</td>
                  <td className="py-1 text-right">{c.total}</td>
                  <td className="py-1 text-right text-slate-500">
                    {pct(c.blocked, c.total)} blocked
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card title="Fixes">
          <p className="text-sm">
            {r.fixes.prsOpened} fix PRs opened, {r.fixes.prsMerged} merged. Mean time to fix:{" "}
            {r.fixes.meanTimeToFixHours === null
              ? "no incidents resolved this month"
              : `${r.fixes.meanTimeToFixHours} hours`}
            .
          </p>
        </Card>
      </div>
      <Card title="Open risks">
        {r.openRisks.length === 0 ? (
          <p className="text-sm text-slate-600">No open incidents at the end of the month.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {r.openRisks.map((o) => (
              <li key={o.incidentId}>
                <Link className="text-brand" href={`/incidents/${o.incidentId}`}>
                  {DETECTOR_COPY[o.detector].name} on <code>{o.route ?? "unknown route"}</code>
                </Link>{" "}
                — {o.severity}, {o.status.replace("_", " ")}, {o.ageDays} days
                {o.blockedByVirtualPatch ? ", blocked by a virtual patch" : ""}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="Protection coverage">
        <ul className="space-y-1 text-sm">
          {r.coverage.map((c) => (
            <li key={c.environment}>
              <strong>{c.environment}</strong>: {c.instancesReporting} instances reported
              {c.modes
                ? ` · ${Object.entries(c.modes)
                    .map(([d, m]) => `${DETECTOR_COPY[d as DetectorId]?.name ?? d}: ${m}`)
                    .join(", ")}`
                : ""}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
