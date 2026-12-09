import {
  appendEvents,
  getApp,
  getIncident,
  linkRepository,
  system,
  withOrg,
  withSystem,
} from "@patchborn/db";
import { type GitHubApp, verifyWebhookSignature, WebhookPayloads } from "@patchborn/github";
import { QUEUES } from "@patchborn/jobs";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { ApiDeps } from "../app.js";
import { ApiError } from "../errors.js";
import { dashboardPrincipal, requireAdmin } from "../plugins/session.js";
import { signState, verifyState } from "../signed-state.js";

/** GitHub App wiring (docs/06 §Webhooks, docs/07). */
export interface GitHubOptions {
  app: GitHubApp;
  /** App slug: https://github.com/apps/<slug> */
  slug: string;
  webhookSecret: string;
  /** Secret for signing the install round-trip state. */
  stateSecret: string;
}

const PR_BRANCH_PREFIX = "patchborn/";
const Callback = z.object({
  installationId: z.coerce.number().int().positive(),
  state: z.string().min(10).max(2000),
  repoFullName: z.string().max(200).optional(),
});

/** Install flow + webhooks. Registered only when a GitHub App is configured. */
export function registerGitHubRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const gh = deps.github;
  const dashboard = deps.dashboard;
  if (!gh || !dashboard) return;
  const principal = (req: FastifyRequest) =>
    dashboardPrincipal(req, deps.db, dashboard.sessions, dashboard.origin);

  app.get("/api/apps/:appId/github/install-url", async (req) => {
    const p = await principal(req);
    requireAdmin(p);
    const { appId } = z.object({ appId: z.string().min(1).max(64) }).parse(req.params);
    await withOrg(deps.db, { orgId: p.orgId, userId: p.userId }, (tx) => getApp(tx, appId));
    const state = signState(
      gh.stateSecret,
      { orgId: p.orgId, userId: p.userId, appId },
      30 * 60_000,
      deps.now(),
    );
    return {
      url: `https://github.com/apps/${gh.slug}/installations/new?state=${encodeURIComponent(state)}`,
    };
  });

  /** "Install it for me" (docs/02 F1, M5.1): queue the onboarding PR for the connected repo. */
  app.post("/api/apps/:appId/onboarding-pr", async (req, reply) => {
    const p = await principal(req);
    requireAdmin(p);
    const { appId } = z.object({ appId: z.string().min(1).max(64) }).parse(req.params);
    const row = await withOrg(deps.db, { orgId: p.orgId, userId: p.userId }, (tx) =>
      getApp(tx, appId),
    );
    if (!row.repoFullName)
      throw new ApiError("state_conflict", "Connect a GitHub repository first.");
    if (row.onboardingPrUrl)
      return reply.status(200).send({ queued: false, url: row.onboardingPrUrl });
    await deps.jobs.send(
      QUEUES.onboardingPr,
      { orgId: p.orgId, appId, userId: p.userId },
      { singletonKey: appId },
    );
    return reply.status(202).send({ queued: true });
  });

  /**
   * GitHub redirects back with `installation_id` and our state. The installation id is
   * attacker-controllable, so the user's own GitHub token must be able to see it.
   */
  app.post("/api/github/install-callback", async (req) => {
    const p = await principal(req);
    requireAdmin(p);
    const body = Callback.parse(req.body);
    const state = verifyState(gh.stateSecret, body.state, deps.now());
    if (
      !state ||
      state.orgId !== p.orgId ||
      state.userId !== p.userId ||
      typeof state.appId !== "string"
    ) {
      throw new ApiError("forbidden", "invalid or expired install state");
    }
    const userToken = await withSystem(deps.db, (tx) =>
      system.githubAccessTokenForUser(tx, p.userId),
    );
    if (!userToken || !(await gh.app.userCanAccessInstallation(userToken, body.installationId))) {
      throw new ApiError("forbidden", "this GitHub installation is not accessible to you");
    }
    const repos = await gh.app.installationRepositories(body.installationId);
    const chosen = body.repoFullName
      ? repos.find((r) => r.fullName === body.repoFullName)
      : repos.length === 1
        ? repos[0]
        : undefined;
    if (body.repoFullName && !chosen)
      throw new ApiError("forbidden", "repository is not part of this installation");
    if (!chosen) return { linked: false, repositories: repos.map((r) => r.fullName) };
    const appId = state.appId;
    const linked = await withOrg(deps.db, { orgId: p.orgId, userId: p.userId }, (tx) =>
      linkRepository(tx, appId, {
        installationId: body.installationId,
        fullName: chosen.fullName,
        defaultBranch: chosen.defaultBranch,
      }),
    );
    return {
      linked: true,
      app: {
        id: linked.id,
        repoFullName: linked.repoFullName,
        defaultBranch: linked.defaultBranch,
      },
    };
  });

  // Webhooks need the raw body for the signature: parse in their own scope.
  void app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser("*", { parseAs: "buffer" }, (_req, body, done) => done(null, body));
    scope.post("/webhooks/github", async (req, reply) => {
      const raw = req.body as Buffer;
      if (
        !verifyWebhookSignature(
          gh.webhookSecret,
          raw,
          req.headers["x-hub-signature-256"] as string | undefined,
        )
      ) {
        throw new ApiError("invalid_token", "invalid webhook signature");
      }
      const delivery = String(req.headers["x-github-delivery"] ?? "");
      const event = String(req.headers["x-github-event"] ?? "");
      if (!delivery) throw new ApiError("validation_failed", "missing delivery id");
      const fresh = await withSystem(deps.db, (tx) =>
        system.claimWebhookDelivery(tx, `github:${delivery}`, "github"),
      );
      if (!fresh) return reply.status(200).send({ duplicate: true });
      const payload: unknown = JSON.parse(raw.toString("utf8"));
      await handleGitHubEvent(deps, event, payload);
      return reply.status(202).send({ ok: true });
    });
  });
}

/** Applies one verified, first-time webhook delivery. */
export async function handleGitHubEvent(
  deps: ApiDeps,
  event: string,
  payload: unknown,
): Promise<void> {
  if (event === "installation") {
    const p = WebhookPayloads.installation.parse(payload);
    if (p.action === "deleted" || p.action === "suspend")
      await withSystem(deps.db, (tx) => system.unlinkInstallation(tx, p.installation.id));
    return;
  }
  if (event === "installation_repositories") {
    const p = WebhookPayloads.installation_repositories.parse(payload);
    const removed = p.repositories_removed.map((r) => r.full_name);
    if (removed.length > 0)
      await withSystem(deps.db, (tx) => system.unlinkInstallation(tx, p.installation.id, removed));
    return;
  }
  if (event === "pull_request") {
    const p = WebhookPayloads.pull_request.parse(payload);
    if (p.action !== "closed" || !p.pull_request.head.ref.startsWith(PR_BRANCH_PREFIX)) return;
    const found = await withSystem(deps.db, (tx) =>
      system.findIncidentByPullRequest(tx, p.repository.full_name, p.pull_request.number),
    );
    if (!found) return;
    await withOrg(deps.db, { orgId: found.orgId }, async (tx) => {
      const inc = await getIncident(tx, found.incidentId);
      if (inc.status !== "fix_proposed") return; // already handled (or a stale PR)
      const merged =
        p.pull_request.merged === true && typeof p.pull_request.merge_commit_sha === "string";
      await appendEvents(tx, {
        orgId: found.orgId,
        streamType: "incident",
        streamId: inc.id,
        expectedVersion: inc.version,
        actor: "system",
        events: merged
          ? [
              {
                type: "PullRequestMerged",
                payload: {
                  prNumber: p.pull_request.number,
                  mergeCommitSha: p.pull_request.merge_commit_sha as string,
                },
              },
            ]
          : [{ type: "PullRequestClosed", payload: { prNumber: p.pull_request.number } }],
      });
    });
  }
  // push: deploy detection uses heartbeat SHAs + the compare API (fix.verify-deploy), not pushes
}
