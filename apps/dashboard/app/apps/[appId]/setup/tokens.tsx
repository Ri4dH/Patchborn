"use client";

import { useState } from "react";
import { Button, Code } from "@/components/ui";
import { mutate } from "@/lib/client-api";
import type { EnvironmentDto, TokenDto } from "@/lib/types";

export function Tokens({
  appId,
  env,
  initial,
  varName,
}: {
  appId: string;
  env: EnvironmentDto;
  initial: TokenDto[];
  varName: string;
}) {
  const [tokens, setTokens] = useState(initial);
  const [fresh, setFresh] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function create() {
    try {
      const r = await mutate<{ id: string; token: string; prefix: string }>(
        `/api/apps/${appId}/environments/${env.id}/tokens`,
        "POST",
        { kind: "live" },
      );
      setFresh(r.token);
      setTokens([
        ...tokens,
        {
          id: r.id,
          prefix: r.prefix,
          createdAt: new Date().toISOString(),
          revokedAt: null,
          lastUsedAt: null,
        },
      ]);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function revoke(id: string) {
    await mutate(`/api/tokens/${id}`, "DELETE");
    setTokens(tokens.map((t) => (t.id === id ? { ...t, revokedAt: new Date().toISOString() } : t)));
  }
  return (
    <div className="mb-6">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="font-medium capitalize">{env.name}</h3>
        <Button variant="secondary" onClick={() => void create()}>
          Create token
        </Button>
      </div>
      {fresh ? <Code>{`${varName}=${fresh}`}</Code> : null}
      {error ? <p className="text-sm text-red-700">{error}</p> : null}
      <ul className="mt-2 text-sm">
        {tokens.map((t) => (
          <li
            key={t.id}
            className="flex items-center justify-between border-b border-slate-100 py-1.5"
          >
            <span className="font-mono">{t.prefix}…</span>
            <span className="text-slate-500">
              {t.revokedAt ? "revoked" : t.lastUsedAt ? "in use" : "not used yet"}
            </span>
            {t.revokedAt ? null : (
              <button type="button" className="text-red-700" onClick={() => void revoke(t.id)}>
                Revoke
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
