"use client";

import { useState } from "react";
import { Button } from "@/components/ui";

/** Starts the GitHub App installation for this app (docs/02 F1, M4.1). */
export function ConnectGitHub({ appId, repo }: { appId: string; repo: string | null }) {
  const [error, setError] = useState<string | null>(null);
  async function connect() {
    const res = await fetch(`/api/apps/${appId}/github/install-url`, {
      credentials: "same-origin",
    });
    if (!res.ok) {
      setError("Could not start the GitHub installation.");
      return;
    }
    window.location.href = ((await res.json()) as { url: string }).url;
  }
  return (
    <div className="flex items-center gap-3">
      {repo ? (
        <span className="text-sm">
          Connected to <code>{repo}</code>
        </span>
      ) : (
        <span className="text-sm text-slate-600">
          Not connected. Fix pull requests need read access to the repository.
        </span>
      )}
      <Button variant="secondary" onClick={() => void connect()}>
        {repo ? "Change repository" : "Connect GitHub"}
      </Button>
      {error ? <span className="text-sm text-red-700">{error}</span> : null}
    </div>
  );
}
