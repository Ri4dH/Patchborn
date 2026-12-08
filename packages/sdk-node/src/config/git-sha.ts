import { join } from "node:path";
import { originals } from "../util/originals.js";

/** CI/PaaS variables checked in order after ENV_VARS.gitSha (docs/04 §Git SHA detection). */
const SHA_VARS = [
  "VERCEL_GIT_COMMIT_SHA",
  "RENDER_GIT_COMMIT",
  "RAILWAY_GIT_COMMIT_SHA",
  "HEROKU_SLUG_COMMIT",
  "SOURCE_VERSION",
  "GITHUB_SHA",
  "COMMIT_SHA",
] as const;

const SHA_RE = /^[0-9a-f]{7,64}$/;

function normalize(value: string | undefined): string | null {
  const v = value?.trim().toLowerCase();
  return v && SHA_RE.test(v) ? v : null;
}

function readGitHead(cwd: string): string | null {
  try {
    const gitDir = join(cwd, ".git");
    const head = originals.readFileSync(join(gitDir, "HEAD"), "utf8").trim();
    if (!head.startsWith("ref: ")) return normalize(head);
    const ref = head.slice(5).trim();
    if (ref.includes("..")) return null;
    try {
      return normalize(originals.readFileSync(join(gitDir, ref), "utf8"));
    } catch {
      const packed = originals.readFileSync(join(gitDir, "packed-refs"), "utf8");
      const line = packed.split("\n").find((l) => l.endsWith(` ${ref}`));
      return normalize(line?.split(" ")[0]);
    }
  } catch {
    return null;
  }
}

/** Detects the deployed commit; `"unknown"` when nothing is available. Runs once at startup. */
export function detectGitSha(
  override: string | null,
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): string {
  const fromOverride = normalize(override ?? undefined);
  if (fromOverride) return fromOverride;
  for (const name of SHA_VARS) {
    const v = normalize(env[name]);
    if (v) return v;
  }
  return readGitHead(cwd) ?? "unknown";
}
