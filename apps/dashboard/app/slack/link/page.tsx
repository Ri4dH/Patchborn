"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Button } from "@/components/ui";
import { mutate } from "@/lib/client-api";

function Link() {
  const token = useSearchParams().get("t") ?? "";
  const [state, setState] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <div className="max-w-lg space-y-4">
      <h1 className="text-2xl font-semibold">Link your Slack account</h1>
      <p className="text-slate-600">
        Buttons in Slack (Not an attack, Retry fix) act with your permissions in this organization.
        Link once; you can then act from Slack.
      </p>
      <Button
        disabled={!token || state?.ok}
        onClick={() =>
          void mutate("/api/slack/link", "POST", { token }).then(
            () =>
              setState({ ok: true, text: "Linked. Go back to Slack and click the button again." }),
            (e: Error) => setState({ ok: false, text: e.message }),
          )
        }
      >
        Link my Slack account
      </Button>
      {state ? <p className={state.ok ? "text-green-700" : "text-red-700"}>{state.text}</p> : null}
    </div>
  );
}

/** Target of the link Slack sends to an unlinked user (M6.6). Requires a signed-in session. */
export default function SlackLinkPage() {
  return (
    <Suspense>
      <Link />
    </Suspense>
  );
}
