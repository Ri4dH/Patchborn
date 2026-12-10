"use client";

import { useState } from "react";
import { Button } from "@/components/ui";
import { mutate } from "@/lib/client-api";

export function SignIn({
  allowPassword,
  demo,
}: {
  allowPassword: boolean;
  /** Demo instance (ADR-0033): one-click sign-in with the public demo login. */
  demo: { email: string; password: string } | null;
}) {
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
  async function signInWith(email: unknown, pass: unknown) {
    try {
      await mutate("/api/auth/sign-in/email", "POST", { email, password: pass });
      window.location.href = "/apps";
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const password = (form: FormData) => signInWith(form.get("email"), form.get("password"));
  if (demo) {
    return (
      <div className="space-y-4">
        <Button className="w-full" onClick={() => void signInWith(demo.email, demo.password)}>
          Open the demo
        </Button>
        <p className="text-xs text-slate-500">
          Local demo instance: no accounts, recorded fixes. Never expose it to a network.
        </p>
        {error ? <p className="text-sm text-red-700">{error}</p> : null}
      </div>
    );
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
