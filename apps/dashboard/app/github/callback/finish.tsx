"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui";
import { mutate } from "@/lib/client-api";

interface Result {
  linked: boolean;
  repositories?: string[];
  app?: { id: string; repoFullName: string };
}

/** Completes the GitHub App installation: link the repo, or let the user choose one. */
export function Finish() {
  const params = useSearchParams();
  const router = useRouter();
  const [choices, setChoices] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const installationId = params.get("installation_id");
  const state = params.get("state");

  async function link(repoFullName?: string) {
    try {
      const r = await mutate<Result>("/api/github/install-callback", "POST", {
        installationId,
        state,
        ...(repoFullName ? { repoFullName } : {}),
      });
      if (r.linked && r.app) router.push(`/apps/${r.app.id}/setup`);
      else setChoices(r.repositories ?? []);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: run once on arrival from GitHub
  useEffect(() => {
    if (installationId && state) void link();
  }, []);

  if (error) return <p className="text-red-700">{error}</p>;
  if (!choices) return <p>Connecting your repository…</p>;
  return (
    <div className="space-y-3">
      <h1 className="text-xl font-semibold">Which repository is this app?</h1>
      <ul className="space-y-2">
        {choices.map((c) => (
          <li key={c}>
            <Button variant="secondary" onClick={() => void link(c)}>
              {c}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
