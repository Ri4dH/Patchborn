"use client";

import { useState } from "react";
import { Button } from "@/components/ui";
import { mutate } from "@/lib/client-api";

/**
 * "Install it for me" (docs/02 F1, M5.1): asks the cloud to open a PR that adds the SDK.
 * Needs a connected repository.
 */
export function InstallPr({
  appId,
  repo,
  prUrl,
}: {
  appId: string;
  repo: string | null;
  prUrl: string | null;
}) {
  const [state, setState] = useState<"idle" | "queued" | "error">("idle");
  const [url, setUrl] = useState(prUrl);
  if (!repo)
    return (
      <p className="text-sm text-slate-600">
        Connect GitHub first, then we can open the install PR for you.
      </p>
    );
  if (url) {
    return (
      <p className="text-sm">
        Install PR opened:{" "}
        <a className="text-brand underline" href={url}>
          review and merge it
        </a>
        , then deploy.
      </p>
    );
  }
  async function open() {
    try {
      const res = (await mutate(`/api/apps/${appId}/onboarding-pr`, "POST", {})) as {
        queued: boolean;
        url?: string;
      };
      if (res.url) setUrl(res.url);
      setState("queued");
    } catch {
      setState("error");
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button onClick={() => void open()} disabled={state === "queued"}>
        Install it for me
      </Button>
      <span className="text-sm text-slate-600">
        {state === "queued"
          ? `We are opening a pull request on ${repo}; refresh in a minute.`
          : `Opens a PR on ${repo} that adds the SDK and loads it at startup. You review and merge it.`}
      </span>
      {state === "error" ? (
        <span className="text-sm text-red-700">Could not start the install PR.</span>
      ) : null}
    </div>
  );
}
