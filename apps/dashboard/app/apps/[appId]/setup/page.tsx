import { ENV_VARS, SDK_PACKAGE_NAME } from "@patchborn/shared";
import { Card, Code } from "@/components/ui";
import { apiGet } from "@/lib/server-api";
import type { AppDto, EnvironmentDto, TokenDto } from "@/lib/types";
import { ConnectGitHub } from "./connect-github";
import { InstallPr } from "./install-pr";
import { Tokens } from "./tokens";

export default async function SetupPage({ params }: { params: Promise<{ appId: string }> }) {
  const { appId } = await params;
  const detail = await apiGet<{ app: AppDto; environments: EnvironmentDto[] }>(
    `/api/apps/${appId}`,
  );
  const tokens = await Promise.all(
    detail.environments.map(async (e) => ({
      env: e,
      tokens: (
        await apiGet<{ tokens: TokenDto[] }>(`/api/apps/${appId}/environments/${e.id}/tokens`)
      ).tokens,
    })),
  );
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Set up {detail.app.name}</h1>
      <Card title="1. Install the SDK">
        <Code>{`npm install ${SDK_PACKAGE_NAME}`}</Code>
      </Card>
      <Card title="2. Load it before your app">
        <Code>{`# ES modules\nnode --import ${SDK_PACKAGE_NAME}/register server.js\n# CommonJS\nnode -r ${SDK_PACKAGE_NAME}/register server.js`}</Code>
        <p className="mt-3 text-sm text-slate-600">
          Optional: <code>app.use(patchborn.expressErrorHandler())</code> shows blocked requests as
          403 instead of 500.
        </p>
      </Card>
      <Card title={`3. Set ${ENV_VARS.token} in your hosting provider`}>
        <p className="mb-4 text-sm text-slate-600">
          Each environment has its own token. A token is shown once; store it as a secret.
        </p>
        {tokens.map(({ env, tokens: list }) => (
          <Tokens key={env.id} appId={appId} env={env} initial={list} varName={ENV_VARS.token} />
        ))}
      </Card>
      <Card title="4. Connect GitHub (for fix pull requests)">
        <ConnectGitHub appId={appId} repo={detail.app.repoFullName} />
        <div className="mt-4 border-t pt-4">
          <InstallPr
            appId={appId}
            repo={detail.app.repoFullName}
            prUrl={detail.app.onboardingPrUrl}
          />
        </div>
      </Card>
      <p className="text-sm text-slate-600">
        Deploy, then this app shows <strong>Protected (watching only)</strong> on its overview
        within a minute.
      </p>
    </div>
  );
}
