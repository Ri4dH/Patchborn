"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Card } from "@/components/ui";
import { mutate } from "@/lib/client-api";

/** Slack app connection for the org (Team plan, M6.6). */
export function SlackCard({
  connected,
  team,
  channel,
}: {
  connected: boolean;
  team: string | null;
  channel: string | null;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  async function add() {
    const res = await fetch("/api/slack/install-url", { credentials: "same-origin" });
    if (!res.ok) {
      setError(
        ((await res.json().catch(() => null)) as { error?: { message?: string } } | null)?.error
          ?.message ?? "Could not start the Slack installation.",
      );
      return;
    }
    window.location.href = ((await res.json()) as { url: string }).url;
  }
  return (
    <Card title="Slack">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        {connected ? (
          <>
            <span>
              Posting to {channel} in {team}. Buttons let linked members ignore an incident or retry
              a fix.
            </span>
            <Button
              variant="secondary"
              onClick={() =>
                void mutate("/api/slack", "DELETE").then(
                  () => router.refresh(),
                  (e: Error) => setError(e.message),
                )
              }
            >
              Disconnect
            </Button>
          </>
        ) : (
          <>
            <span className="text-slate-600">
              Get incident alerts in Slack and act on them there.
            </span>
            <Button onClick={() => void add()}>Add to Slack</Button>
          </>
        )}
        {error ? <span className="text-red-700">{error}</span> : null}
      </div>
    </Card>
  );
}
