import type { AppSettings } from "@patchborn/shared/schemas";
import { apiGet } from "@/lib/server-api";
import type { AppDto } from "@/lib/types";
import { SettingsForm } from "./form";

/** App settings (docs/02 F6). Changes reach every SDK instance within 60 s. */
export default async function SettingsPage({ params }: { params: Promise<{ appId: string }> }) {
  const { appId } = await params;
  const d = await apiGet<{ app: AppDto; settings: AppSettings }>(`/api/apps/${appId}`);
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Settings — {d.app.name}</h1>
      <SettingsForm appId={appId} initial={d.settings} />
    </div>
  );
}
