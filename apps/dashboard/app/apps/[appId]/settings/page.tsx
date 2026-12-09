import type { AppSettings } from "@patchborn/shared/schemas";
import { apiGet } from "@/lib/server-api";
import type { AppDto, EnvironmentDto } from "@/lib/types";
import { SettingsForm } from "./form";
import { SelfAttack, type SelfAttackDto } from "./self-attack";

/** App settings (docs/02 F6). Changes reach every SDK instance within 60 s. */
export default async function SettingsPage({ params }: { params: Promise<{ appId: string }> }) {
  const { appId } = await params;
  const d = await apiGet<{ app: AppDto; settings: AppSettings; environments: EnvironmentDto[] }>(
    `/api/apps/${appId}`,
  );
  const staging = await Promise.all(
    d.environments
      .filter((e) => e.name === "staging")
      .map(async (e) => ({
        environmentId: e.id,
        ...(await apiGet<Omit<SelfAttackDto, "environmentId">>(
          `/api/environments/${e.id}/self-attack`,
        )),
      })),
  );
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Settings — {d.app.name}</h1>
      <SettingsForm appId={appId} initial={d.settings} />
      {staging.map((s) => (
        <SelfAttack key={s.environmentId} data={s} />
      ))}
    </div>
  );
}
