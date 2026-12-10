import type { DetectorId, IncidentStatus, Severity } from "@patchborn/shared";
import { Badge, Card, Code } from "@/components/ui";
import { DETECTOR_COPY, eventCopy, SEVERITY_TONE, STATUS_COPY, timeAgo } from "@/lib/copy";
import { apiGet } from "@/lib/server-api";
import type { DetectionDto, IncidentDto, TimelineEventDto } from "@/lib/types";
import { Actions } from "./actions";
import { type FixAttemptDto, NeedsHuman, type Suggestion } from "./needs-human";
import { ProposedFix } from "./proposed-fix";

interface Detail {
  incident: IncidentDto;
  virtualPatch: { status: string } | null;
  timeline: TimelineEventDto[];
  detections: DetectionDto[];
  fixAttempts: FixAttemptDto[];
  suggestion: Suggestion | null;
  /** Best patch + analysis for any status (null when the agent produced none). */
  fix: Suggestion | null;
  /** Demo instance: fixes are recorded, PR links are not real (ADR-0033). */
  demo: boolean;
}

export default async function IncidentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await apiGet<Detail>(`/api/incidents/${id}`);
  const i = d.incident;
  const copy = DETECTOR_COPY[i.detector as DetectorId];
  const status = STATUS_COPY[i.status as IncidentStatus];
  const sample = d.detections[0];
  const blocked = i.blockedCount > 0 || d.virtualPatch?.status === "active";
  return (
    <div className="space-y-6">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={SEVERITY_TONE[i.severity as Severity]}>{i.severity}</Badge>
          <Badge tone={status.tone}>{status.label}</Badge>
          {d.virtualPatch?.status === "active" ? (
            <Badge tone="green">Blocked by virtual patch</Badge>
          ) : null}
        </div>
        <h1 className="mt-2 text-2xl font-semibold">{copy?.plain ?? i.detector}</h1>
        <p className="mt-1 text-slate-600">
          {copy?.name} on <code>{i.route ?? "an unknown route"}</code>
          {i.appFrame ? (
            <>
              {" "}
              reached <code>{`${i.appFrame.file}:${i.appFrame.line}`}</code>
            </>
          ) : null}
          . {blocked ? "Patchborn blocked it." : "Patchborn watched it (monitor mode)."}{" "}
          {status.next}
        </p>
        {i.prUrl && !d.demo ? (
          <p className="mt-2">
            <a className="text-brand underline" href={i.prUrl}>
              View the fix pull request
            </a>
          </p>
        ) : null}
        {i.needsHumanReason ? <p className="mt-2 text-amber-800">{i.needsHumanReason}</p> : null}
      </div>
      <Actions
        incidentId={i.id}
        status={i.status}
        virtualPatchActive={d.virtualPatch?.status === "active"}
      />
      {i.status !== "needs_human" ? (
        <ProposedFix fix={d.fix} demo={d.demo} prUrl={i.prUrl} />
      ) : null}
      {i.status === "needs_human" ? (
        <NeedsHuman suggestion={d.suggestion} attempts={d.fixAttempts} />
      ) : null}
      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Evidence">
          {sample ? (
            <dl className="space-y-2 text-sm">
              <div>
                <dt className="text-slate-500">Input</dt>
                <dd>
                  <code>
                    {sample.input.source}.{sample.input.path}
                  </code>
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Payload (redacted)</dt>
                <dd>
                  <Code>{sample.input.snippet}</Code>
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">What it changed</dt>
                <dd>
                  <Code>{sample.operationSnippet}</Code>
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Sink</dt>
                <dd>
                  <code>{i.sink}</code>
                </dd>
              </div>
            </dl>
          ) : (
            <p className="text-sm text-slate-500">No sample stored (retention may have expired).</p>
          )}
        </Card>
        <Card title="Stack (your code only)">
          <ol className="space-y-1 font-mono text-xs">
            {(sample?.appFrames ?? (i.appFrame ? [i.appFrame] : [])).map((f) => (
              <li key={`${f.file}:${f.line}:${f.function ?? ""}`}>
                {f.function ?? "(anonymous)"} — {f.file}:{f.line}
              </li>
            ))}
          </ol>
          <p className="mt-3 text-sm text-slate-600">
            {i.detectionCount} attacks ({i.blockedCount} blocked) · first seen{" "}
            {timeAgo(i.firstSeen)} · last seen {timeAgo(i.lastSeen)}
          </p>
        </Card>
      </div>
      <Card title="Timeline">
        <ol className="space-y-2 text-sm">
          {d.timeline.map((e) => (
            <li key={e.id} className="flex gap-3">
              <span className="w-28 shrink-0 text-slate-500">{timeAgo(e.createdAt)}</span>
              <span>
                {eventCopy(e.type)}
                {e.actor.startsWith("user:") ? " (by a team member)" : ""}
              </span>
            </li>
          ))}
        </ol>
      </Card>
    </div>
  );
}
