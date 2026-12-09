"use client";

import type { Plan } from "@patchborn/shared";
import { useState } from "react";
import { Button } from "@/components/ui";
import { mutate } from "@/lib/client-api";

export function BillingActions({
  plan,
  upgradesEnabled,
  portal,
}: {
  plan: Plan;
  upgradesEnabled: boolean;
  portal: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const go = async (path: string, body: unknown) => {
    try {
      const { url } = (await mutate(path, "POST", body)) as { url: string };
      window.location.href = url;
    } catch (e) {
      setError((e as Error).message);
    }
  };
  if (!upgradesEnabled)
    return <p className="text-sm text-slate-600">Upgrades are not available yet.</p>;
  return (
    <div className="flex flex-wrap items-center gap-3">
      {plan === "free" ? (
        <>
          <Button onClick={() => void go("/api/billing/checkout", { plan: "pro" })}>
            Upgrade to Pro (per app)
          </Button>
          <Button
            variant="secondary"
            onClick={() => void go("/api/billing/checkout", { plan: "team" })}
          >
            Upgrade to Team
          </Button>
        </>
      ) : null}
      {portal ? (
        <Button variant="secondary" onClick={() => void go("/api/billing/portal", {})}>
          Manage billing
        </Button>
      ) : null}
      {error ? <span className="text-sm text-red-700">{error}</span> : null}
    </div>
  );
}
