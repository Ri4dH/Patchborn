import { execFile, spawn } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { newId } from "@patchborn/shared";
import type { FixRunner, VerifyJobInput, VerifyRunResult } from "./runner.js";

const run = promisify(execFile);

export interface DockerVerifierOptions {
  /** Image with node, npm/pnpm/yarn (corepack) and git; default node:24-bookworm. */
  image?: string;
  docker?: string;
  timeoutMs?: number;
  memory?: string;
  cpus?: string;
  /** Tests: clone from a local path instead of GitHub. */
  cloneSource?: (fullName: string) => string;
  workRoot?: string;
}

/**
 * Deterministic verification (M7, ADR-0032): the generated `verify.sh` runs in a locked-down
 * throwaway container instead of a verifier agent session: same script, same result
 * files, no model involved and no per-run agent cost. The repository is cloned on the host
 * with the read-only token passed through git's environment (never in argv, the container
 * or files); the container gets no secrets.
 */
export class DockerVerifier {
  private readonly o: Required<Omit<DockerVerifierOptions, "cloneSource">> &
    Pick<DockerVerifierOptions, "cloneSource">;

  constructor(opts: DockerVerifierOptions = {}) {
    this.o = {
      image: opts.image ?? "node:24-bookworm",
      docker: opts.docker ?? "docker",
      timeoutMs: opts.timeoutMs ?? 30 * 60_000,
      memory: opts.memory ?? "4g",
      cpus: opts.cpus ?? "2",
      workRoot: opts.workRoot ?? tmpdir(),
      ...(opts.cloneSource ? { cloneSource: opts.cloneSource } : {}),
    };
  }

  async runVerification(input: VerifyJobInput): Promise<VerifyRunResult> {
    const id = newId("evt").replace("evt_", "ver_");
    const work = mkdtempSync(join(this.o.workRoot, "pb-verify-"));
    const repo = join(work, "repo");
    const out = join(work, "out");
    const uploads = join(work, "uploads");
    mkdirSync(out);
    mkdirSync(uploads);
    chmodSync(out, 0o777);
    writeFileSync(join(uploads, "fix.patch"), input.patch);
    writeFileSync(join(uploads, "verify.sh"), input.verifySh);
    try {
      await this.clone(input, repo);
      const status = await this.container(id, input, repo, out, uploads);
      const files = Object.fromEntries(
        readdirSync(out).map((f) => [f, readFileSync(join(out, f), "utf8").slice(0, 200_000)]),
      );
      return {
        sessionId: id,
        status,
        files,
        listCostUsd: 0,
        detail: status === "completed" ? "" : "verification container timed out",
      };
    } catch (err) {
      return {
        sessionId: id,
        status: "error",
        files: {},
        listCostUsd: 0,
        detail: err instanceof Error ? err.message.slice(0, 500) : String(err),
      };
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }

  private async clone(input: VerifyJobInput, dest: string): Promise<void> {
    const local = this.o.cloneSource?.(input.repo.fullName);
    const url = local ?? `https://github.com/${input.repo.fullName}.git`;
    const auth = Buffer.from(`x-access-token:${input.repo.readToken}`).toString("base64");
    const env = {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      ...(local
        ? {}
        : {
            GIT_CONFIG_COUNT: "1",
            GIT_CONFIG_KEY_0: "http.extraHeader",
            GIT_CONFIG_VALUE_0: `Authorization: Basic ${auth}`,
          }),
    };
    await run("git", ["clone", "--quiet", "--no-checkout", url, dest], {
      env,
      timeout: 10 * 60_000,
    });
    await run("git", ["-C", dest, "remote", "remove", "origin"], { env }); // nothing points back
  }

  private container(
    id: string,
    input: VerifyJobInput,
    repo: string,
    out: string,
    uploads: string,
  ): Promise<"completed" | "interrupted"> {
    const uid =
      typeof process.getuid === "function"
        ? `${process.getuid()}:${process.getgid?.() ?? 0}`
        : "1000:1000";
    const args = [
      "run",
      "--rm",
      "--name",
      id,
      "--cap-drop",
      "ALL",
      "--security-opt",
      "no-new-privileges",
      "--pids-limit",
      "512",
      "--memory",
      this.o.memory,
      "--cpus",
      this.o.cpus,
      "--user",
      uid,
      "-e",
      "HOME=/tmp",
      "-e",
      "CI=1",
      "-e",
      "npm_config_cache=/tmp/.npm",
      "-e",
      "COREPACK_HOME=/tmp/.corepack",
      "-e",
      "GIT_CONFIG_COUNT=1",
      "-e",
      "GIT_CONFIG_KEY_0=safe.directory",
      "-e",
      "GIT_CONFIG_VALUE_0=*",
      "-v",
      `${repo}:${input.repo.mountPath}`,
      "-v",
      `${out}:/mnt/session/outputs`,
      "-v",
      `${uploads}:/mnt/session/uploads:ro`,
      "-w",
      input.repo.mountPath,
      this.o.image,
      "bash",
      "/mnt/session/uploads/verify.sh",
    ];
    return new Promise((resolve) => {
      const child = spawn(this.o.docker, args, { stdio: "ignore" });
      const timer = setTimeout(() => {
        spawn(this.o.docker, ["kill", id], { stdio: "ignore" });
        resolve("interrupted");
      }, this.o.timeoutMs);
      child.on("close", () => {
        clearTimeout(timer);
        resolve("completed");
      });
    });
  }
}

/** Fixer on Managed Agents, verification in a local container (VERIFY_RUNNER=docker). */
export class HybridRunner implements FixRunner {
  constructor(
    private readonly fixer: FixRunner,
    private readonly verifier: Pick<DockerVerifier, "runVerification">,
  ) {}
  runFix(...args: Parameters<FixRunner["runFix"]>) {
    return this.fixer.runFix(...args);
  }
  runVerification(input: VerifyJobInput): Promise<VerifyRunResult> {
    return this.verifier.runVerification(input);
  }
  deleteSession(id: string): Promise<void> {
    return id.startsWith("ver_") ? Promise.resolve() : this.fixer.deleteSession(id);
  }
}
