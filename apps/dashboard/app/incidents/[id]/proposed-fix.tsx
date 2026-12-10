import { Badge, Card } from "@/components/ui";
import { parseUnifiedDiff } from "@/lib/diff";
import type { Suggestion } from "./needs-human";

const LINE_TONE: Record<string, string> = {
  add: "bg-green-50 text-green-900",
  del: "bg-red-50 text-red-900",
  hunk: "bg-slate-100 text-slate-500",
  context: "text-slate-700",
  file: "",
};

/**
 * The proposed fix as a diff: the agent's verified patch and its explanation. In demo mode the
 * patch is a recorded fix (ADR-0033) and is labeled as such. Patch text is untrusted agent
 * output and is rendered only as text.
 */
export function ProposedFix({
  fix,
  demo,
  prUrl,
}: {
  fix: Suggestion | null;
  demo: boolean;
  prUrl: string | null;
}) {
  const patch = fix?.patch;
  if (!patch || patch.stage !== "verified") return null;
  const report = fix.analysis?.report;
  const files = parseUnifiedDiff(patch.patch);
  return (
    <Card title="Proposed fix">
      <div className="space-y-4 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="green">Verified: replay test fails before, passes after</Badge>
          {demo ? <Badge tone="amber">Recorded demo fix — no AI agent ran</Badge> : null}
          {prUrl && !demo ? (
            <a className="text-brand underline" href={prUrl}>
              Pull request
            </a>
          ) : null}
        </div>
        {demo ? (
          <p className="text-slate-600">
            This instance runs in demo mode. The fix pipeline (patch safety checks, verification
            verdict, pull request record) ran for real, but the patch itself was recorded for the
            example app. Configure the fix agent and a GitHub App for real fixes
            (docs/self-hosting.md).
          </p>
        ) : null}
        {report ? (
          <dl className="grid gap-2 md:grid-cols-2">
            <div>
              <dt className="text-slate-500">Root cause</dt>
              <dd>{report.rootCause}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Fix</dt>
              <dd>{report.fixDescription}</dd>
            </div>
          </dl>
        ) : null}
        {files.map((f) => (
          <div key={f.path} className="overflow-hidden rounded-md border">
            <div className="flex justify-between border-b bg-slate-50 px-3 py-1.5 font-mono text-xs">
              <span>{f.path}</span>
              <span>
                <span className="text-green-700">+{f.added}</span>{" "}
                <span className="text-red-700">−{f.removed}</span>
              </span>
            </div>
            <pre className="overflow-x-auto text-xs leading-5">
              {f.lines.map((l, n) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: diff lines have no identity
                <div key={n} className={`px-3 ${LINE_TONE[l.kind]}`}>
                  {l.text || " "}
                </div>
              ))}
            </pre>
          </div>
        ))}
      </div>
    </Card>
  );
}
