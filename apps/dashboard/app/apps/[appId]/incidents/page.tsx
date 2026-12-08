import type { DetectorId, IncidentStatus, Severity } from "@patchborn/shared";
import Link from "next/link";
import { Badge, Empty } from "@/components/ui";
import { DETECTOR_COPY, SEVERITY_TONE, STATUS_COPY, timeAgo } from "@/lib/copy";
import { apiGet } from "@/lib/server-api";
import type { IncidentDto } from "@/lib/types";

const FILTERS: { label: string; value: string }[] = [
  { label: "Active", value: "open,fixing,fix_proposed,fix_merged,verifying,needs_human" },
  { label: "Resolved", value: "resolved" },
  { label: "Ignored", value: "ignored" },
  { label: "All", value: "" },
];

export default async function IncidentsPage({
  params,
  searchParams,
}: {
  params: Promise<{ appId: string }>;
  searchParams: Promise<{ status?: string }>;
}) {
  const { appId } = await params;
  const { status = FILTERS[0]?.value ?? "" } = await searchParams;
  const { incidents } = await apiGet<{ incidents: IncidentDto[] }>(
    `/api/apps/${appId}/incidents${status ? `?status=${encodeURIComponent(status)}` : ""}`,
  );
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Incidents</h1>
      <nav className="flex gap-3 text-sm">
        {FILTERS.map((f) => (
          <Link
            key={f.label}
            href={`?status=${encodeURIComponent(f.value)}`}
            className={f.value === status ? "font-semibold text-brand" : "text-slate-600"}
          >
            {f.label}
          </Link>
        ))}
      </nav>
      {incidents.length === 0 ? (
        <Empty>Nothing here. When someone attacks your app, it shows up in this list.</Empty>
      ) : (
        <table className="w-full overflow-hidden rounded-lg border border-slate-200 bg-white text-sm">
          <thead className="bg-slate-50 text-left text-slate-500">
            <tr>
              <th className="p-3">What happened</th>
              <th className="p-3">Where</th>
              <th className="p-3">Status</th>
              <th className="p-3">Attacks</th>
              <th className="p-3">Last seen</th>
            </tr>
          </thead>
          <tbody>
            {incidents.map((i) => (
              <tr key={i.id} className="border-t border-slate-100 hover:bg-slate-50">
                <td className="p-3">
                  <Link
                    href={`/incidents/${i.id}`}
                    className="font-medium text-slate-900 hover:text-brand"
                  >
                    {DETECTOR_COPY[i.detector as DetectorId]?.name ?? i.detector}
                  </Link>
                  <span className="ml-2">
                    <Badge tone={SEVERITY_TONE[i.severity as Severity]}>{i.severity}</Badge>
                  </span>
                </td>
                <td className="p-3 font-mono text-xs">
                  {i.route ?? "—"}
                  {i.appFrame ? (
                    <>
                      <br />
                      {`${i.appFrame.file}:${i.appFrame.line}`}
                    </>
                  ) : null}
                </td>
                <td className="p-3">
                  <Badge tone={STATUS_COPY[i.status as IncidentStatus].tone}>
                    {STATUS_COPY[i.status as IncidentStatus].label}
                  </Badge>
                </td>
                <td className="p-3">
                  {i.detectionCount} ({i.blockedCount} blocked)
                </td>
                <td className="p-3 text-slate-500">{timeAgo(i.lastSeen)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
