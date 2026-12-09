"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui";
import { mutate } from "@/lib/client-api";
import { canStartFix } from "@/lib/copy";

export function Actions({
  incidentId,
  status,
  virtualPatchActive,
}: {
  incidentId: string;
  status: string;
  virtualPatchActive: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [ignoring, setIgnoring] = useState(false);
  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const done = status === "resolved" || status === "ignored";
  return (
    <div className="flex flex-wrap items-center gap-3">
      {canStartFix(status) ? (
        <Button
          onClick={() => void run(() => mutate(`/api/incidents/${incidentId}/fix`, "POST", {}))}
        >
          {status === "needs_human" ? "Try the fix again" : "Try a fix"}
        </Button>
      ) : null}
      {!done ? (
        <Button
          variant="secondary"
          onClick={() =>
            void run(() =>
              mutate(`/api/incidents/${incidentId}/virtual-patch`, "POST", {
                active: !virtualPatchActive,
              }),
            )
          }
        >
          {virtualPatchActive ? "Stop blocking this code path" : "Block this code path"}
        </Button>
      ) : null}
      {!done && !ignoring ? (
        <Button variant="secondary" onClick={() => setIgnoring(true)}>
          Not an attack
        </Button>
      ) : null}
      {ignoring ? (
        <form
          action={(f) =>
            void run(() =>
              mutate(`/api/incidents/${incidentId}/ignore`, "POST", { reason: f.get("reason") }),
            )
          }
          className="flex gap-2"
        >
          <input
            name="reason"
            required
            maxLength={500}
            placeholder="Why is this a false positive?"
            className="rounded-md border px-3 py-2 text-sm"
          />
          <Button variant="danger" type="submit">
            Ignore
          </Button>
        </form>
      ) : null}
      {error ? <p className="text-sm text-red-700">{error}</p> : null}
    </div>
  );
}
