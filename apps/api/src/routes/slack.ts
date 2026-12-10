import {
  deleteSlackInstallation,
  getOrgBilling,
  getSlackInstallation,
  linkSlackUser,
  listMyMemberships,
  saveSlackInstallation,
  slackUserLink,
  system,
  withOrg,
  withSystem,
  withUser,
} from "@patchborn/db";
import { limitsFor } from "@patchborn/shared";
import {
  ACTIONS,
  BlockActions,
  encryptSecret,
  type SlackApi,
  verifySlackSignature,
} from "@patchborn/slack";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { ApiDeps } from "../app.js";
import { ApiError } from "../errors.js";
import { ignoreIncident, requestFix } from "../incident-actions.js";
import { dashboardPrincipal, requireAdmin } from "../plugins/session.js";
import { signState, verifyState } from "../signed-state.js";

/** Slack app wiring (M6.6); absent → Slack interactivity is off (webhooks still work). */
export interface SlackOptions {
  api: SlackApi;
  clientId: string;
  signingSecret: string;
  /** AES key for bot tokens at rest (32 bytes base64). */
  tokenKey: string;
  stateSecret: string;
  /** Public URL of GET /slack/oauth/callback. */
  redirectUri: string;
}

const SCOPES = "chat:write,incoming-webhook";

/** Install flow, account linking and signed interactivity (ignore / retry fix from Slack). */
export function registerSlackRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const slack = deps.slack;
  const dashboard = deps.dashboard;
  if (!slack || !dashboard) return;
  const auth = (req: FastifyRequest) =>
    dashboardPrincipal(req, deps.db, dashboard.sessions, dashboard.origin);

  app.get("/api/slack", async (req) => {
    const p = await auth(req);
    const inst = await withOrg(deps.db, { orgId: p.orgId, userId: p.userId }, (tx) =>
      getSlackInstallation(tx, p.orgId),
    );
    return {
      connected: inst !== null,
      team: inst?.teamName ?? null,
      channel: inst?.channelName ?? null,
    };
  });

  app.get("/api/slack/install-url", async (req) => {
    const p = await auth(req);
    requireAdmin(p);
    const plan = await withOrg(
      deps.db,
      { orgId: p.orgId, userId: p.userId },
      async (tx) => (await getOrgBilling(tx, p.orgId, new Date(deps.now()))).plan,
    );
    if (!limitsFor(plan, deps.env.billingEnabled === true).slack)
      throw new ApiError("plan_limit", "The Slack app is part of the Team plan.");
    const state = signState(
      slack.stateSecret,
      { orgId: p.orgId, userId: p.userId },
      30 * 60_000,
      deps.now(),
    );
    const q = new URLSearchParams({
      client_id: slack.clientId,
      scope: SCOPES,
      state,
      redirect_uri: slack.redirectUri,
    });
    return { url: `https://slack.com/oauth/v2/authorize?${q}` };
  });

  app.get("/slack/oauth/callback", async (req, reply) => {
    const q = z
      .object({ code: z.string().min(1).max(500), state: z.string().min(10).max(2000) })
      .parse(req.query);
    const s = verifyState(slack.stateSecret, q.state, deps.now()) as {
      orgId?: string;
      userId?: string;
    } | null;
    if (!s?.orgId || !s.userId) throw new ApiError("forbidden", "invalid or expired state");
    const inst = await slack.api.oauthAccess(q.code, slack.redirectUri);
    await withOrg(deps.db, { orgId: s.orgId, userId: s.userId }, (tx) =>
      saveSlackInstallation(tx, {
        orgId: s.orgId as string,
        teamId: inst.teamId,
        teamName: inst.teamName,
        botTokenEnc: encryptSecret(inst.botToken, slack.tokenKey),
        channelId: inst.channelId,
        channelName: inst.channelName,
        installedBy: s.userId as string,
      }),
    );
    return reply.redirect(`${dashboard.origin}/billing?slack=connected`, 302);
  });

  app.delete("/api/slack", async (req) => {
    const p = await auth(req);
    requireAdmin(p);
    await withOrg(deps.db, { orgId: p.orgId, userId: p.userId }, (tx) =>
      deleteSlackInstallation(tx, p.orgId),
    );
    return { connected: false };
  });

  /** A Slack user clicked a link from an ephemeral message: bind them to the signed-in user. */
  app.post("/api/slack/link", async (req) => {
    const p = await auth(req);
    const { token } = z.object({ token: z.string().min(10).max(2000) }).parse(req.body);
    const t = verifyState(slack.stateSecret, token, deps.now()) as {
      teamId?: string;
      slackUserId?: string;
      orgId?: string;
    } | null;
    if (!t?.teamId || !t.slackUserId || !t.orgId)
      throw new ApiError("forbidden", "invalid or expired link");
    if (t.orgId !== p.orgId)
      throw new ApiError("forbidden", "this Slack workspace belongs to another organization");
    await withOrg(deps.db, { orgId: p.orgId, userId: p.userId }, (tx) =>
      linkSlackUser(tx, {
        teamId: t.teamId as string,
        slackUserId: t.slackUserId as string,
        orgId: p.orgId,
        userId: p.userId,
      }),
    );
    return { linked: true };
  });

  void app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser("*", { parseAs: "buffer" }, (_req, body, done) => done(null, body));
    scope.post("/webhooks/slack/interactions", async (req, reply) => {
      const raw = req.body as Buffer;
      const ts = req.headers["x-slack-request-timestamp"];
      const sig = req.headers["x-slack-signature"];
      if (
        !verifySlackSignature(
          raw,
          typeof ts === "string" ? ts : undefined,
          typeof sig === "string" ? sig : undefined,
          slack.signingSecret,
          Math.floor(deps.now() / 1000),
        )
      ) {
        throw new ApiError("forbidden", "invalid signature");
      }
      let payload: BlockActions;
      try {
        payload = BlockActions.parse(
          JSON.parse(new URLSearchParams(raw.toString("utf8")).get("payload") ?? "null"),
        );
      } catch {
        return reply.status(200).send(); // other interaction types are not used
      }
      // answer Slack within 3 s; the action runs in the background and replies by response_url
      void handleAction(deps, slack, payload).catch((err: unknown) =>
        req.log.error({ err }, "slack action failed"),
      );
      return reply.status(200).send();
    });
  });
}

async function handleAction(deps: ApiDeps, slack: SlackOptions, p: BlockActions): Promise<void> {
  const say = (text: string) =>
    slack.api.respond(p.response_url, {
      text,
      response_type: "ephemeral",
      replace_original: false,
    });
  const action = p.actions[0];
  if (
    !action?.value ||
    (action.action_id !== ACTIONS.ignore && action.action_id !== ACTIONS.retryFix)
  )
    return;
  const orgId = await withSystem(deps.db, (tx) => system.orgIdBySlackTeam(tx, p.team.id));
  if (!orgId) return;
  const userId = await withOrg(deps.db, { orgId }, (tx) => slackUserLink(tx, p.team.id, p.user.id));
  if (!userId) {
    const token = signState(
      slack.stateSecret,
      { teamId: p.team.id, slackUserId: p.user.id, orgId },
      30 * 60_000,
      deps.now(),
    );
    return say(
      `Link your Slack account to act from here: ${deps.dashboard?.origin}/slack/link?t=${encodeURIComponent(token)} (sign in, then click Link). The link expires in 30 minutes.`,
    );
  }
  // the linked user must still be a member of the org; actions run with their rights
  const memberships = await withUser(deps.db, userId, (tx) => listMyMemberships(tx, userId));
  if (!memberships.some((m) => m.orgId === orgId))
    return say("You are no longer a member of this organization.");
  const actor = { orgId, userId };
  try {
    if (action.action_id === ACTIONS.ignore) {
      await ignoreIncident(deps.db, actor, action.value, "Marked as not an attack from Slack");
      await say("Marked as not an attack. The block on this code path was lifted.");
    } else {
      await requestFix(deps.db, deps.jobs, actor, action.value);
      await say("Fix requested. A pull request follows when the fix is verified.");
    }
  } catch (err) {
    await say(
      err instanceof ApiError ? err.message : "That did not work; try it from the dashboard.",
    );
  }
}
