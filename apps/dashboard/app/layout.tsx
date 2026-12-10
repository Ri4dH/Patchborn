import { BRAND } from "@patchborn/shared";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: BRAND.name,
  description: "Attacks blocked inside your app, fixed by pull request.",
};

/** Every page renders per request so Next can apply the CSP nonce from proxy.ts (ADR-0025). */
export default async function RootLayout({ children }: { children: ReactNode }) {
  await connection();
  return (
    <html lang="en">
      <body>
        <header className="border-b border-slate-200 bg-white">
          <nav className="mx-auto flex max-w-6xl items-center gap-6 px-6 py-3">
            <Link href="/apps" className="font-semibold text-brand">
              {BRAND.name}
            </Link>
            <Link href="/apps" className="text-sm text-slate-600 hover:text-slate-900">
              Apps
            </Link>
            <Link href="/billing" className="text-sm text-slate-600 hover:text-slate-900">
              Instance
            </Link>
            <Link href="/docs" className="text-sm text-slate-600 hover:text-slate-900">
              Docs
            </Link>
          </nav>
        </header>
        <main className="mx-auto max-w-6xl px-6 py-8">{children}</main>
      </body>
    </html>
  );
}
