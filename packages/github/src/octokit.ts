import { createAppAuth } from "@octokit/auth-app";
import { Octokit } from "@octokit/rest";
import {
  type CompareResult,
  type FileChange,
  type GitHubApp,
  type InstalledRepo,
  splitRepo,
  type TokenPermissions,
} from "./types.js";

export interface GitHubAppCredentials {
  appId: string;
  /** PEM private key of the GitHub App (KMS / sealed secret in production, docs/09 T8). */
  privateKey: string;
}

/** GitHub App backed by Octokit. Installation tokens are minted per call and never stored. */
export class OctokitGitHubApp implements GitHubApp {
  constructor(
    private readonly creds: GitHubAppCredentials,
    private readonly baseUrl = "https://api.github.com",
  ) {}

  private forInstallation(installationId: number): Octokit {
    return new Octokit({
      baseUrl: this.baseUrl,
      authStrategy: createAppAuth,
      auth: { appId: this.creds.appId, privateKey: this.creds.privateKey, installationId },
    });
  }

  async installationRepositories(installationId: number): Promise<InstalledRepo[]> {
    const gh = this.forInstallation(installationId);
    const repos = await gh.paginate(gh.apps.listReposAccessibleToInstallation, { per_page: 100 });
    return repos.map((r) => ({
      fullName: r.full_name,
      defaultBranch: r.default_branch,
      private: r.private,
    }));
  }

  async userCanAccessInstallation(
    userAccessToken: string,
    installationId: number,
  ): Promise<boolean> {
    const gh = new Octokit({ baseUrl: this.baseUrl, auth: userAccessToken });
    const installations = await gh.paginate(gh.apps.listInstallationsForAuthenticatedUser, {
      per_page: 100,
    });
    return installations.some((i) => i.id === installationId);
  }

  async mintToken(
    installationId: number,
    opts: { repositories: string[]; permissions: TokenPermissions },
  ): Promise<{ token: string; expiresAt: string }> {
    const auth = createAppAuth({
      appId: this.creds.appId,
      privateKey: this.creds.privateKey,
      request: new Octokit({ baseUrl: this.baseUrl }).request,
    });
    const res = await auth({
      type: "installation",
      installationId,
      repositoryNames: opts.repositories,
      permissions: opts.permissions,
      refresh: true,
    });
    return { token: res.token, expiresAt: res.expiresAt };
  }

  async branchHead(installationId: number, fullName: string, branch: string): Promise<string> {
    const { owner, repo } = splitRepo(fullName);
    const res = await this.forInstallation(installationId).repos.getBranch({ owner, repo, branch });
    return res.data.commit.sha;
  }

  async getFile(
    installationId: number,
    fullName: string,
    path: string,
    ref: string,
  ): Promise<string | null> {
    const { owner, repo } = splitRepo(fullName);
    try {
      const res = await this.forInstallation(installationId).repos.getContent({
        owner,
        repo,
        path,
        ref,
      });
      const data = res.data as { type?: string; content?: string; encoding?: string };
      if (data.type !== "file" || typeof data.content !== "string") return null;
      return Buffer.from(data.content, data.encoding === "base64" ? "base64" : "utf8").toString(
        "utf8",
      );
    } catch (err) {
      if ((err as { status?: number }).status === 404) return null;
      throw err;
    }
  }

  async compare(
    installationId: number,
    fullName: string,
    base: string,
    head: string,
  ): Promise<CompareResult> {
    const { owner, repo } = splitRepo(fullName);
    const res = await this.forInstallation(installationId).repos.compareCommitsWithBasehead({
      owner,
      repo,
      basehead: `${base}...${head}`,
    });
    return { status: res.data.status, aheadBy: res.data.ahead_by, behindBy: res.data.behind_by };
  }

  async createBranchCommit(
    installationId: number,
    fullName: string,
    args: {
      baseSha: string;
      branch: string;
      message: string;
      files: FileChange[];
      author: { name: string; email: string };
    },
  ): Promise<{ commitSha: string }> {
    const { owner, repo } = splitRepo(fullName);
    const gh = this.forInstallation(installationId);
    const base = await gh.git.getCommit({ owner, repo, commit_sha: args.baseSha });
    const tree = await Promise.all(
      args.files.map(async (f) => {
        if (f.content === null)
          return { path: f.path, mode: "100644" as const, type: "blob" as const, sha: null };
        const blob = await gh.git.createBlob({
          owner,
          repo,
          content: Buffer.from(f.content).toString("base64"),
          encoding: "base64",
        });
        return { path: f.path, mode: "100644" as const, type: "blob" as const, sha: blob.data.sha };
      }),
    );
    const newTree = await gh.git.createTree({ owner, repo, base_tree: base.data.tree.sha, tree });
    const commit = await gh.git.createCommit({
      owner,
      repo,
      message: args.message,
      tree: newTree.data.sha,
      parents: [args.baseSha],
      author: args.author,
    });
    await gh.git.createRef({ owner, repo, ref: `refs/heads/${args.branch}`, sha: commit.data.sha });
    return { commitSha: commit.data.sha };
  }

  async openPullRequest(
    installationId: number,
    fullName: string,
    args: { head: string; base: string; title: string; body: string; labels: string[] },
  ): Promise<{ number: number; url: string }> {
    const { owner, repo } = splitRepo(fullName);
    const gh = this.forInstallation(installationId);
    const pr = await gh.pulls.create({
      owner,
      repo,
      head: args.head,
      base: args.base,
      title: args.title,
      body: args.body,
      draft: false,
      maintainer_can_modify: true,
    });
    if (args.labels.length > 0)
      await gh.issues.addLabels({ owner, repo, issue_number: pr.data.number, labels: args.labels });
    return { number: pr.data.number, url: pr.data.html_url };
  }
}
