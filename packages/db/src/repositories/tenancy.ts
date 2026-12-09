import { createHash } from "node:crypto";
import { newId, newSdkToken, tokenDisplayPrefix } from "@patchborn/shared";
import { AppSettings, AppSettingsPatch } from "@patchborn/shared/schemas";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { Tx } from "../client.js";
import { NotFoundError } from "../errors.js";
import { bumpConfigVersion } from "../projections/index.js";
import { apps, environments, memberships, orgs, sdkTokens } from "../schema/index.js";

export type AppRow = typeof apps.$inferSelect;
export type EnvironmentRow = typeof environments.$inferSelect;

/** sha256 hex of an SDK token (only the hash is stored). */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Creates an org with `userId` as owner. Run inside withOrg({ orgId, userId }). */
export async function createOrg(
  tx: Tx,
  args: { orgId: string; name: string; userId: string },
): Promise<void> {
  await tx.insert(orgs).values({ id: args.orgId, name: args.name });
  await tx.insert(memberships).values({ orgId: args.orgId, userId: args.userId, role: "owner" });
}

/** Orgs the current user belongs to (withUser scope). */
export async function listMyMemberships(tx: Tx, userId: string) {
  return tx
    .select()
    .from(memberships)
    .where(eq(memberships.userId, userId))
    .orderBy(asc(memberships.createdAt));
}

export async function getOrg(tx: Tx, orgId: string) {
  const [row] = await tx.select().from(orgs).where(eq(orgs.id, orgId));
  return row ?? null;
}

export async function createApp(
  tx: Tx,
  args: { orgId: string; name: string; framework?: string | null; environments?: string[] },
): Promise<{ app: AppRow; environments: EnvironmentRow[] }> {
  const id = newId("app");
  const [app] = await tx
    .insert(apps)
    .values({
      id,
      orgId: args.orgId,
      name: args.name,
      framework: args.framework ?? null,
      settings: AppSettings.parse({}),
    })
    .returning();
  const envs = await tx
    .insert(environments)
    .values(
      (args.environments ?? ["production"]).map((name) => ({
        id: newId("env"),
        appId: id,
        orgId: args.orgId,
        name,
      })),
    )
    .returning();
  return { app: app as AppRow, environments: envs };
}

export async function listApps(tx: Tx): Promise<AppRow[]> {
  return tx.select().from(apps).orderBy(asc(apps.createdAt));
}

export async function getApp(tx: Tx, appId: string): Promise<AppRow> {
  const [row] = await tx.select().from(apps).where(eq(apps.id, appId));
  if (!row) throw new NotFoundError(`app ${appId}`);
  return row;
}

/** Validated settings of an app (defaults applied). */
export async function getAppSettings(tx: Tx, appId: string): Promise<AppSettings> {
  return AppSettings.parse((await getApp(tx, appId)).settings);
}

/** Merges a settings patch and bumps every environment's config version. */
export async function updateAppSettings(
  tx: Tx,
  appId: string,
  patch: AppSettingsPatch,
): Promise<AppSettings> {
  const current = await getAppSettings(tx, appId);
  const next = AppSettings.parse({ ...current, ...AppSettingsPatch.parse(patch) });
  await tx.update(apps).set({ settings: next }).where(eq(apps.id, appId));
  for (const env of await listEnvironments(tx, appId)) await bumpConfigVersion(tx, env.id);
  return next;
}

/** Records an admin's consent to code processing by the fix agent (docs/07 §Data handling). */
export async function recordAutoFixConsent(
  tx: Tx,
  appId: string,
  userId: string,
  now: Date,
): Promise<AppSettings> {
  const current = await getAppSettings(tx, appId);
  const next = AppSettings.parse({ ...current, autoFixConsent: { userId, at: now.toISOString() } });
  await tx.update(apps).set({ settings: next }).where(eq(apps.id, appId));
  return next;
}

export async function listEnvironments(tx: Tx, appId: string): Promise<EnvironmentRow[]> {
  return tx
    .select()
    .from(environments)
    .where(eq(environments.appId, appId))
    .orderBy(asc(environments.createdAt));
}

export async function getEnvironment(tx: Tx, environmentId: string): Promise<EnvironmentRow> {
  const [row] = await tx.select().from(environments).where(eq(environments.id, environmentId));
  if (!row) throw new NotFoundError(`environment ${environmentId}`);
  return row;
}

/** Creates an SDK token; the plaintext is returned once and never stored (docs/09). */
export async function createSdkToken(
  tx: Tx,
  args: { orgId: string; environmentId: string; kind: "live" | "test" },
): Promise<{ id: string; token: string; prefix: string }> {
  await getEnvironment(tx, args.environmentId); // visible to this tenant?
  const token = newSdkToken(args.kind);
  const id = newId("tok");
  const prefix = tokenDisplayPrefix(token);
  await tx.insert(sdkTokens).values({
    id,
    orgId: args.orgId,
    environmentId: args.environmentId,
    prefix,
    hash: hashToken(token),
  });
  return { id, token, prefix };
}

export async function listSdkTokens(tx: Tx, environmentId: string) {
  return tx
    .select({
      id: sdkTokens.id,
      prefix: sdkTokens.prefix,
      createdAt: sdkTokens.createdAt,
      revokedAt: sdkTokens.revokedAt,
      lastUsedAt: sdkTokens.lastUsedAt,
    })
    .from(sdkTokens)
    .where(eq(sdkTokens.environmentId, environmentId))
    .orderBy(asc(sdkTokens.createdAt));
}

export async function revokeSdkToken(tx: Tx, tokenId: string): Promise<void> {
  const rows = await tx
    .update(sdkTokens)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(sdkTokens.id, tokenId), isNull(sdkTokens.revokedAt)))
    .returning({ id: sdkTokens.id });
  if (rows.length === 0) throw new NotFoundError(`token ${tokenId}`);
}

/** Resolved token principal (from the security-definer lookup). */
export interface TokenPrincipal {
  tokenId: string;
  orgId: string;
  environmentId: string;
  appId: string;
}

/**
 * Token → environment, callable as the RLS role before any org is known (it uses the
 * `sdk_token_lookup` security-definer function, which returns ids only).
 */
export async function lookupSdkToken(tx: Tx, token: string): Promise<TokenPrincipal | null> {
  const res = await tx.execute(
    sql`SELECT token_id, org_id, environment_id, app_id FROM sdk_token_lookup(${hashToken(token)})`,
  );
  const row = res.rows[0] as
    | { token_id: string; org_id: string; environment_id: string; app_id: string }
    | undefined;
  return row
    ? {
        tokenId: row.token_id,
        orgId: row.org_id,
        environmentId: row.environment_id,
        appId: row.app_id,
      }
    : null;
}

export async function touchSdkToken(tx: Tx, tokenId: string): Promise<void> {
  await tx.update(sdkTokens).set({ lastUsedAt: sql`now()` }).where(eq(sdkTokens.id, tokenId));
}

/** Links a GitHub repository (via the App installation) to an app (docs/06 install flow). */
/** Records the onboarding PR of an app (M5.1). */
export async function setOnboardingPr(tx: Tx, appId: string, url: string): Promise<void> {
  await tx.update(apps).set({ onboardingPrUrl: url }).where(eq(apps.id, appId));
}

export async function linkRepository(
  tx: Tx,
  appId: string,
  repo: { installationId: number; fullName: string; defaultBranch: string },
): Promise<AppRow> {
  const [row] = await tx
    .update(apps)
    .set({
      githubInstallationId: repo.installationId,
      repoFullName: repo.fullName,
      defaultBranch: repo.defaultBranch,
    })
    .where(eq(apps.id, appId))
    .returning();
  if (!row) throw new NotFoundError(`app ${appId}`);
  return row;
}
