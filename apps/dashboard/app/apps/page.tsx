import Link from "next/link";
import { Card, Empty } from "@/components/ui";
import { apiGet } from "@/lib/server-api";
import type { AppDto } from "@/lib/types";
import { CreateApp } from "./create-app";

export default async function AppsPage() {
  const { apps } = await apiGet<{ apps: AppDto[] }>("/api/apps");
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Your apps</h1>
      {apps.length === 0 ? (
        <Empty>No apps yet. Create one to get your SDK token.</Empty>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {apps.map((a) => (
            <li key={a.id}>
              <Link
                href={`/apps/${a.id}`}
                className="block rounded-lg border border-slate-200 bg-white p-4 hover:border-brand"
              >
                <span className="font-medium">{a.name}</span>
                <span className="ml-2 text-sm text-slate-500">{a.framework ?? "Node.js"}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Card title="Add an app">
        <CreateApp />
      </Card>
    </div>
  );
}
