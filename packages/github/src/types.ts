/** A repository the GitHub App installation can access. */
export interface InstalledRepo {
  fullName: string;
  defaultBranch: string;
  private: boolean;
}

/** Fine-grained installation token permissions (GitHub's names). */
export type TokenPermissions = Partial<
  Record<"contents" | "pull_requests" | "issues" | "metadata", "read" | "write">
>;

export interface FileChange {
  path: string;
  /** New UTF-8 content, or null to delete the file. */
  content: string | null;
}

export interface CompareResult {
  status: "ahead" | "behind" | "identical" | "diverged";
  aheadBy: number;
  behindBy: number;
}

/**
 * Everything Patchborn does with GitHub (docs/06, docs/07), as a narrow interface so the
 * pipeline is tested with a fake. There is deliberately **no merge operation**: Patchborn
 * never merges or enables auto-merge (CLAUDE.md invariant 5).
 */
export interface GitHubApp {
  /** Repositories an installation grants access to. */
  installationRepositories(installationId: number): Promise<InstalledRepo[]>;
  /** True if the signed-in user (GitHub OAuth token) can access this installation. */
  userCanAccessInstallation(userAccessToken: string, installationId: number): Promise<boolean>;
  /**
   * Short-lived installation token limited to `repositories` and `permissions` (docs/07 step 4:
   * the fix agent gets `contents: read` only).
   */
  mintToken(
    installationId: number,
    opts: { repositories: string[]; permissions: TokenPermissions },
  ): Promise<{ token: string; expiresAt: string }>;
  /** Head commit SHA of a branch. */
  branchHead(installationId: number, fullName: string, branch: string): Promise<string>;
  /** File content at a ref, or null when it does not exist. */
  getFile(
    installationId: number,
    fullName: string,
    path: string,
    ref: string,
  ): Promise<string | null>;
  /** How `head` relates to `base` (deploy detection: is the merge commit in the deployed SHA). */
  compare(
    installationId: number,
    fullName: string,
    base: string,
    head: string,
  ): Promise<CompareResult>;
  /** Creates one commit on a new branch from `baseSha` with the given file changes. */
  createBranchCommit(
    installationId: number,
    fullName: string,
    args: {
      baseSha: string;
      branch: string;
      message: string;
      files: FileChange[];
      author: { name: string; email: string };
    },
  ): Promise<{ commitSha: string }>;
  /** Opens a (non-draft) pull request and adds labels. Never requests auto-merge. */
  openPullRequest(
    installationId: number,
    fullName: string,
    args: { head: string; base: string; title: string; body: string; labels: string[] },
  ): Promise<{ number: number; url: string }>;
}

/** Splits `owner/repo`. Throws on anything else. */
export function splitRepo(fullName: string): { owner: string; repo: string } {
  const m = /^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/.exec(fullName);
  if (!m?.[1] || !m[2]) throw new TypeError(`invalid repository name: ${fullName}`);
  return { owner: m[1], repo: m[2] };
}
