import { Badge, Card, Code } from "@/components/ui";
import { failureCopy } from "@/lib/copy";

export interface Suggestion {
  analysis: {
    attemptNo: number;
    report: {
      status: string;
      summary: string;
      rootCause: string;
      fixDescription: string;
      safePattern: string;
      risks: string[];
    };
  } | null;
  patch: { attemptNo: number; stage: string; patch: string } | null;
}

export interface FixAttemptDto {
  id: string;
  attemptNo: number;
  status: string;
  failureReason: string | null;
  failureDetail: string | null;
  prNumber: number | null;
}

const STAGE_COPY: Record<string, string> = {
  verified: "passed verification",
  validated: "passed our safety checks but failed verification",
  produced: "did not pass our safety checks",
};

/**
 * What the agent learned when it could not finish (docs/07 §Retries): its analysis, the best
 * patch it produced as a starting point, and why each attempt stopped. Agent text is shown as
 * plain text (React escapes it), never as HTML.
 */
export function NeedsHuman({
  suggestion,
  attempts,
}: {
  suggestion: Suggestion | null;
  attempts: FixAttemptDto[];
}) {
  const report = suggestion?.analysis?.report;
  return (
    <Card title="What the fix agent found">
      <div className="space-y-4 text-sm">
        {report ? (
          <dl className="space-y-2">
            <div>
              <dt className="text-slate-500">Summary</dt>
              <dd>{report.summary}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Root cause</dt>
              <dd>{report.rootCause}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Suggested approach</dt>
              <dd>
                {report.fixDescription}{" "}
                <span className="text-slate-500">({report.safePattern})</span>
              </dd>
            </div>
            {report.risks.length > 0 ? (
              <div>
                <dt className="text-slate-500">Watch out for</dt>
                <dd>
                  <ul className="list-disc pl-5">
                    {report.risks.map((r) => (
                      <li key={r}>{r}</li>
                    ))}
                  </ul>
                </dd>
              </div>
            ) : null}
          </dl>
        ) : (
          <p className="text-slate-600">The agent left no analysis for this incident.</p>
        )}
        {suggestion?.patch ? (
          <div>
            <p className="mb-2">
              Starting point from attempt {suggestion.patch.attemptNo}: this patch{" "}
              {STAGE_COPY[suggestion.patch.stage] ?? "was not verified"}. Review it before using any
              of it.
            </p>
            <Code>{suggestion.patch.patch}</Code>
          </div>
        ) : null}
        <ol className="space-y-1">
          {attempts.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-2">
              <Badge tone={a.status === "failed" ? "amber" : "blue"}>Attempt {a.attemptNo}</Badge>
              <span>
                {a.status === "failed"
                  ? failureCopy(a.failureReason)
                  : a.status === "pr_opened"
                    ? `Opened PR #${a.prNumber}`
                    : "Running"}
              </span>
              {a.failureDetail ? (
                <span className="text-slate-500">{a.failureDetail.slice(0, 200)}</span>
              ) : null}
            </li>
          ))}
        </ol>
      </div>
    </Card>
  );
}
