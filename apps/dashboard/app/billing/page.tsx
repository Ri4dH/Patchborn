import type { Plan, PlanLimits } from "@patchborn/shared";
import { Badge, Card } from "@/components/ui";
import { apiGet, apiTry } from "@/lib/server-api";
import { BillingActions } from "./actions";
import { SlackCard } from "./slack";

interface BillingDto {
  plan: Plan;
  status: string;
  periodStart: string;
  periodEnd: string | null;
  limits: PlanLimits;
  usage: {
    apps: number;
    fixPrs: { appId: string; name: string; used: number }[];
    fixPrsTotal: number;
  };
  upgradesEnabled: boolean;
  portal: boolean;
}

const PLAN_NAME: Record<Plan, string> = { free: "Free", pro: "Pro", team: "Team" };

/** Plan, usage this period and upgrades (docs/02 §Plans and limits, M5.2). */
export default async function BillingPage() {
  const b = await apiGet<BillingDto>("/api/billing");
  // the Slack app is optional on the server: show the card only when it is configured
  const slack = await apiTry<{ connected: boolean; team: string | null; channel: string | null }>(
    "/api/slack",
    { allow404: true },
  );
  const fix = b.limits.fixPrs;
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <h1 className="text-2xl font-semibold">Billing</h1>
        <Badge tone="blue">{PLAN_NAME[b.plan]}</Badge>
        {b.status === "past_due" ? <Badge tone="amber">Payment failed</Badge> : null}
      </div>
      {b.status === "past_due" ? (
        <p className="text-amber-800">
          Your last payment failed. Protection keeps running; update your payment method to keep fix
          PRs and other paid features.
        </p>
      ) : null}
      <Card title={`This period (since ${b.periodStart.slice(0, 10)})`}>
        <dl className="grid gap-3 text-sm md:grid-cols-2">
          <div>
            <dt className="text-slate-500">Apps</dt>
            <dd>
              {b.usage.apps}
              {b.limits.maxApps === null ? " (billed per app)" : ` of ${b.limits.maxApps}`}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">Fix PRs</dt>
            <dd>
              {fix.per === "org"
                ? `${b.usage.fixPrsTotal} of ${fix.limit} this month`
                : b.usage.fixPrs.map((a) => `${a.name}: ${a.used} of ${fix.limit}`).join(" · ")}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">Event history</dt>
            <dd>{b.limits.maxRetentionDays} days</dd>
          </div>
          <div>
            <dt className="text-slate-500">Slack · monthly report · self-attack</dt>
            <dd>
              {[b.limits.slack, b.limits.monthlyReport, b.limits.selfAttack]
                .map((x) => (x ? "yes" : "no"))
                .join(" · ")}
            </dd>
          </div>
        </dl>
      </Card>
      <BillingActions plan={b.plan} upgradesEnabled={b.upgradesEnabled} portal={b.portal} />
      {slack?.ok ? <SlackCard {...slack.data} /> : null}
      <p className="text-sm text-slate-600">
        Blocking and virtual patches work on every plan, and they keep working if a payment fails.
      </p>
    </div>
  );
}
