"use client";

import { useState } from "react";
import { Button } from "@/components/ui";
import { mutate } from "@/lib/client-api";

export function SignIn({ allowPassword }: { allowPassword: boolean }) {
  const [error, setError] = useState<string | null>(null);
  async function github() {
    try {
      const r = await mutate<{ url?: string }>("/api/auth/sign-in/social", "POST", {
        provider: "github",
        callbackURL: "/apps",
      });
      if (r.url) window.location.href = r.url;
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function password(form: FormData) {
    try {
      await mutate("/api/auth/sign-in/email", "POST", {
        email: form.get("email"),
        password: form.get("password"),
      });
      window.location.href = "/apps";
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <div className="space-y-4">
      <Button className="w-full" onClick={() => void github()}>
        Continue with GitHub
      </Button>
      {allowPassword ? (
        <form action={(f) => void password(f)} className="space-y-2 text-left">
          <p className="text-xs text-slate-500">Local development sign-in</p>
          <input
            name="email"
            type="email"
            required
            placeholder="you@example.com"
            className="w-full rounded-md border px-3 py-2 text-sm"
          />
          <input
            name="password"
            type="password"
            required
            placeholder="password"
            className="w-full rounded-md border px-3 py-2 text-sm"
          />
          <Button variant="secondary" className="w-full" type="submit">
            Sign in
          </Button>
        </form>
      ) : null}
      {error ? <p className="text-sm text-red-700">{error}</p> : null}
    </div>
  );
}
