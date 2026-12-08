import type {
  CompareResult,
  FileChange,
  GitHubApp,
  InstalledRepo,
  TokenPermissions,
} from "./types.js";

/** In-memory GitHub for tests (London-school): records every call, never touches the network. */
export class FakeGitHubApp implements GitHubApp {
  repos = new Map<number, InstalledRepo[]>();
  userInstallations = new Map<string, number[]>();
  files = new Map<string, string>(); // `${fullName}@${ref}:${path}`
  heads = new Map<string, string>(); // `${fullName}#${branch}`
  compareResults = new Map<string, CompareResult>(); // `${base}...${head}`
  tokens: { installationId: number; repositories: string[]; permissions: TokenPermissions }[] = [];
  commits: {
    fullName: string;
    baseSha: string;
    branch: string;
    message: string;
    files: FileChange[];
  }[] = [];
  pulls: {
    fullName: string;
    head: string;
    base: string;
    title: string;
    body: string;
    labels: string[];
  }[] = [];
  private seq = 0;

  async installationRepositories(installationId: number): Promise<InstalledRepo[]> {
    return this.repos.get(installationId) ?? [];
  }
  async userCanAccessInstallation(
    userAccessToken: string,
    installationId: number,
  ): Promise<boolean> {
    return (this.userInstallations.get(userAccessToken) ?? []).includes(installationId);
  }
  async mintToken(
    installationId: number,
    opts: { repositories: string[]; permissions: TokenPermissions },
  ) {
    this.tokens.push({ installationId, ...opts });
    return {
      token: `ghs_fake${++this.seq}`,
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    };
  }
  async branchHead(_i: number, fullName: string, branch: string): Promise<string> {
    const sha = this.heads.get(`${fullName}#${branch}`);
    if (!sha) throw Object.assign(new Error("Branch not found"), { status: 404 });
    return sha;
  }
  async getFile(_i: number, fullName: string, path: string, ref: string): Promise<string | null> {
    return this.files.get(`${fullName}@${ref}:${path}`) ?? null;
  }
  async compare(_i: number, _f: string, base: string, head: string): Promise<CompareResult> {
    return (
      this.compareResults.get(`${base}...${head}`) ?? {
        status: "diverged",
        aheadBy: 0,
        behindBy: 0,
      }
    );
  }
  async createBranchCommit(
    _i: number,
    fullName: string,
    args: { baseSha: string; branch: string; message: string; files: FileChange[] },
  ) {
    this.commits.push({ fullName, ...args });
    return { commitSha: `c${String(++this.seq).padStart(39, "0")}` };
  }
  async openPullRequest(
    _i: number,
    fullName: string,
    args: { head: string; base: string; title: string; body: string; labels: string[] },
  ) {
    this.pulls.push({ fullName, ...args });
    const number = this.pulls.length;
    return { number, url: `https://github.com/${fullName}/pull/${number}` };
  }
}
