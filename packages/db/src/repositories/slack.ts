import { and, eq } from "drizzle-orm";
import type { Tx } from "../client.js";
import { slackInstallations, slackUserLinks } from "../schema/index.js";

export type SlackInstallationRow = typeof slackInstallations.$inferSelect;

export async function saveSlackInstallation(
  tx: Tx,
  row: Omit<SlackInstallationRow, "createdAt">,
): Promise<void> {
  await tx
    .insert(slackInstallations)
    .values(row)
    .onConflictDoUpdate({
      target: slackInstallations.orgId,
      set: {
        teamId: row.teamId,
        teamName: row.teamName,
        botTokenEnc: row.botTokenEnc,
        channelId: row.channelId,
        channelName: row.channelName,
        installedBy: row.installedBy,
      },
    });
}

export async function getSlackInstallation(
  tx: Tx,
  orgId: string,
): Promise<SlackInstallationRow | null> {
  const [r] = await tx.select().from(slackInstallations).where(eq(slackInstallations.orgId, orgId));
  return r ?? null;
}

export async function deleteSlackInstallation(tx: Tx, orgId: string): Promise<void> {
  await tx.delete(slackInstallations).where(eq(slackInstallations.orgId, orgId));
  await tx.delete(slackUserLinks).where(eq(slackUserLinks.orgId, orgId));
}

export async function linkSlackUser(
  tx: Tx,
  l: { teamId: string; slackUserId: string; orgId: string; userId: string },
): Promise<void> {
  await tx
    .insert(slackUserLinks)
    .values(l)
    .onConflictDoUpdate({
      target: [slackUserLinks.teamId, slackUserLinks.slackUserId],
      set: { userId: l.userId, orgId: l.orgId },
    });
}

export async function slackUserLink(
  tx: Tx,
  teamId: string,
  slackUserId: string,
): Promise<string | null> {
  const [r] = await tx
    .select({ userId: slackUserLinks.userId })
    .from(slackUserLinks)
    .where(and(eq(slackUserLinks.teamId, teamId), eq(slackUserLinks.slackUserId, slackUserId)));
  return r?.userId ?? null;
}
