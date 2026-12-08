"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui";
import { mutate } from "@/lib/client-api";

export function CreateApp() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  async function create(form: FormData) {
    try {
      const envs = form.get("staging") ? ["production", "staging"] : ["production"];
      const r = await mutate<{ app: { id: string } }>("/api/apps", "POST", {
        name: form.get("name"),
        environments: envs,
      });
      router.push(`/apps/${r.app.id}/setup`);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <form action={(f) => void create(f)} className="flex flex-wrap items-end gap-3">
      <label className="text-sm">
        App name
        <input
          name="name"
          required
          maxLength={80}
          className="ml-2 rounded-md border px-3 py-2"
          placeholder="my-api"
        />
      </label>
      <label className="text-sm">
        <input type="checkbox" name="staging" className="mr-1" />
        also a staging environment
      </label>
      <Button type="submit">Create app</Button>
      {error ? <p className="w-full text-sm text-red-700">{error}</p> : null}
    </form>
  );
}
