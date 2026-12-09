import { getApp, setOnboardingPr, withOrg } from "@patchborn/db";
import type { JobPayload, QUEUES } from "@patchborn/jobs";
import { BRAND, ENV_VARS, SDK_PACKAGE_NAME, SDK_VERSION } from "@patchborn/shared";
import type { WorkerDeps } from "../deps.js";
import { type OnboardingPlan, planOnboarding } from "./plan.js";

export const ONBOARDING_BRANCH = `${BRAND.name.toLowerCase()}/install`;

const INSTALL_CMD = { npm: "npm install", pnpm: "pnpm install", yarn: "yarn install" } as const;

/** PR body for the onboarding PR: what changes, the two steps left to the human, privacy. */
export function onboardingPrBody(plan: OnboardingPlan, setupUrl: string): string {
  const load =
    plan.method === "manual"
      ? [
          `**One manual step:** we could not find where your app starts (${plan.manualReason}). Load the SDK before any other module, either with`,
          "```bash",
          `node --import ${SDK_PACKAGE_NAME}/register <your entry file>`,
          "```",
          `or as the first line of your entry file: \`import "${SDK_PACKAGE_NAME}/register";\``,
        ].join("\n")
      : `The SDK loads before your app code (${plan.method === "start-script" ? "start script flag" : "first line of the entry file"}).`;
  return [
    `This PR installs [${BRAND.name}](https://${BRAND.domain}) runtime protection. It blocks SQL, shell, path-traversal and SSRF attacks at the dangerous call and reports them to your dashboard.`,
    "",
    "## Changes",
    ...plan.changes.map((c) => `- ${c}`),
    "",
    load,
    "",
    "## Before you merge",
    `1. **Update the lockfile** on this branch: run \`${INSTALL_CMD[plan.packageManager]}\` and push. ${BRAND.name} does not run package managers on your code, so CI with a frozen lockfile fails until you do.`,
    `2. **Set \`${ENV_VARS.token}\`** in your hosting provider's environment variables (copy it from the [setup page](${setupUrl})). Never commit it.`,
    "",
    `After you deploy, your dashboard shows **Protected (monitor mode)** within a minute. Monitor mode only reports; you choose when to block.`,
    "",
    "## Safety",
    `- The SDK fails open: if it errors, your code runs unchanged. \`${ENV_VARS.disable}=true\` turns it off.`,
    "- It sends only detections with a redacted snippet of the matched input. It never sends request bodies, cookies, headers or secrets.",
    "",
    "---",
    `Opened by ${BRAND.name} at your request; a human reviews and merges. ${BRAND.name} never merges.`,
  ].join("\n");
}

export type OnboardingResultSummary =
  | { outcome: "pr_opened"; url: string; method: OnboardingPlan["method"] }
  | { outcome: "skipped"; reason: string };

/** `onboarding.pr` (docs/06): open the "Install it for me" PR on the app's connected repo. */
export async function handleOnboardingPr(
  deps: WorkerDeps,
  job: JobPayload<typeof QUEUES.onboardingPr>,
): Promise<OnboardingResultSummary> {
  const github = deps.fix?.github ?? deps.github;
  if (!github) return { outcome: "skipped", reason: "GitHub App not configured" };
  const app = await withOrg(deps.db, { orgId: job.orgId }, (tx) => getApp(tx, job.appId));
  if (!app.repoFullName || !app.githubInstallationId || !app.defaultBranch) {
    return { outcome: "skipped", reason: "no repository connected" };
  }
  if (app.onboardingPrUrl)
    return { outcome: "skipped", reason: `already opened: ${app.onboardingPrUrl}` };
  const base = await github.branchHead(
    app.githubInstallationId,
    app.repoFullName,
    app.defaultBranch,
  );
  const plan = await planOnboarding(
    (p) => github.getFile(app.githubInstallationId as number, app.repoFullName as string, p, base),
    SDK_VERSION,
  );
  if ("skip" in plan) return { outcome: "skipped", reason: plan.skip };
  const title = `chore: add ${BRAND.name} runtime protection`;
  await github.createBranchCommit(app.githubInstallationId, app.repoFullName, {
    baseSha: base,
    branch: ONBOARDING_BRANCH,
    message: title,
    files: plan.files,
    author: { name: `${BRAND.name} Bot`, email: `bot@${BRAND.domain}` },
  });
  const pr = await github.openPullRequest(app.githubInstallationId, app.repoFullName, {
    head: ONBOARDING_BRANCH,
    base: app.defaultBranch,
    title,
    body: onboardingPrBody(plan, `${deps.dashboardOrigin}/apps/${app.id}/setup`),
    labels: [BRAND.name.toLowerCase()],
  });
  await withOrg(deps.db, { orgId: job.orgId }, (tx) => setOnboardingPr(tx, app.id, pr.url));
  deps.log.info("onboarding PR opened", { appId: app.id, method: plan.method });
  return { outcome: "pr_opened", url: pr.url, method: plan.method };
}
