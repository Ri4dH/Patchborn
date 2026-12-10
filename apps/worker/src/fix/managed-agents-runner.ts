import type Anthropic from "@anthropic-ai/sdk";
import { toFile } from "@anthropic-ai/sdk";
import type { FixAgentConfig } from "./config.js";
import type {
  FixJobInput,
  FixRunner,
  FixRunResult,
  RunStatus,
  VerifyJobInput,
  VerifyRunResult,
} from "./runner.js";

type SessionEvent = Anthropic.Beta.Sessions.BetaManagedAgentsStreamSessionEvents;
type CreateParams = Anthropic.Beta.Sessions.SessionCreateParams;

const MANAGED_AGENTS_BETA = "managed-agents-2026-04-01";
/** Result codes verify.sh writes (bundle/verify-sh.ts); the verdict needs all of them. */
const VERIFY_RESULT_CODES = [
  "setup",
  "install",
  "baseline",
  "apply-test",
  "before",
  "apply",
  "after-single",
  "after",
];
const MAX_RECONNECTS = 5;

/** USD → minor-unit integer string for `max_list_cost` (cents, no decimals). */
export function usdToCents(usd: number): string {
  return String(Math.max(1, Math.round(usd * 100)));
}

/** `{amount: "123", currency: "USD"}` → 1.23 */
export function listCostUsd(cost: { amount: string } | null | undefined): number {
  return cost ? Number(cost.amount) / 100 : 0;
}

interface DrainOutcome {
  status: RunStatus;
  outcomeResult: string | null;
  detail: string;
}

/**
 * FixRunner on Anthropic Managed Agents (docs/07). Agents and the environment are created by
 * `ant apply` (agents/); this class only creates sessions pinned to explicit agent versions,
 * drains events, downloads outputs and deletes sessions for retention.
 */
export class ManagedAgentsRunner implements FixRunner {
  constructor(
    private readonly client: Anthropic,
    private readonly config: FixAgentConfig,
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((r) => setTimeout(r, ms)),
  ) {}

  private async upload(name: string, content: string): Promise<string> {
    const meta = await this.client.beta.files.upload({
      file: await toFile(Buffer.from(content), name),
    });
    return meta.id;
  }

  private repoResource(input: {
    repo: FixJobInput["repo"];
  }): NonNullable<CreateParams["resources"]>[number] {
    return {
      type: "github_repository",
      url: `https://github.com/${input.repo.fullName}`,
      authorization_token: input.repo.readToken, // stays in Anthropic's git proxy, never in the sandbox
      mount_path: input.repo.mountPath,
      checkout: { type: "commit", sha: input.repo.sha },
    };
  }

  async runFix(
    input: FixJobInput,
    opts: { budgetUsd: number; signal: AbortSignal },
  ): Promise<FixRunResult> {
    const [incidentId, playbookId] = await Promise.all([
      this.upload("incident.json", input.files.incidentJson),
      this.upload("playbook.md", input.files.playbookMd),
    ]);
    const session = await this.client.beta.sessions.create({
      agent: {
        type: "agent",
        id: this.config.FIXER_AGENT_ID,
        version: this.config.FIXER_AGENT_VERSION,
      },
      environment_id: this.config.FIX_ENVIRONMENT_ID,
      title: `fix ${input.incidentId} #${input.attemptNo}`,
      metadata: { incident: input.incidentId, attempt: String(input.attemptNo), role: "fixer" },
      budget: {
        type: "limit",
        max_list_cost: { amount: usdToCents(opts.budgetUsd), currency: "USD" },
      },
      resources: [
        this.repoResource(input),
        { type: "file", file_id: incidentId, mount_path: "/incident.json" },
        { type: "file", file_id: playbookId, mount_path: "/playbook.md" },
      ],
      initial_events: [
        {
          type: "user.define_outcome",
          description: input.outcome.description,
          rubric: { type: "text", content: input.outcome.rubric },
          max_iterations: input.outcome.maxIterations,
        },
      ],
    });
    const drained = await this.drain(session.id, opts.signal);
    const files =
      drained.status === "error"
        ? {}
        : await this.outputs(session.id, {
            names: ["fix.patch", "report.json"],
            required: ["report.json"],
          });
    const final = await this.client.beta.sessions.retrieve(session.id);
    return {
      sessionId: session.id,
      agentVersion: this.config.FIXER_AGENT_VERSION,
      status: drained.status,
      outcomeResult: drained.outcomeResult ?? final.outcome_evaluations.at(-1)?.result ?? null,
      patch: files["fix.patch"] ?? null,
      report: files["report.json"] ?? null,
      listCostUsd: listCostUsd(final.usage.list_cost),
      detail: drained.detail,
    };
  }

  async runVerification(
    input: VerifyJobInput,
    opts: { budgetUsd: number },
  ): Promise<VerifyRunResult> {
    const [patchId, scriptId] = await Promise.all([
      this.upload("fix.patch", input.patch),
      this.upload("verify.sh", input.verifySh),
    ]);
    const session = await this.client.beta.sessions.create({
      agent: {
        type: "agent",
        id: this.config.VERIFIER_AGENT_ID,
        version: this.config.VERIFIER_AGENT_VERSION,
      },
      environment_id: this.config.FIX_ENVIRONMENT_ID,
      title: `verify ${input.incidentId} #${input.attemptNo}`,
      metadata: { incident: input.incidentId, attempt: String(input.attemptNo), role: "verifier" },
      budget: {
        type: "limit",
        max_list_cost: { amount: usdToCents(opts.budgetUsd), currency: "USD" },
      },
      resources: [
        this.repoResource(input),
        { type: "file", file_id: patchId, mount_path: "/fix.patch" },
        { type: "file", file_id: scriptId, mount_path: "/verify.sh" },
      ],
      initial_events: [
        {
          type: "user.message",
          content: [{ type: "text", text: "Run the verification script now." }],
        },
      ],
    });
    const drained = await this.drain(session.id, new AbortController().signal);
    const files = await this.outputs(session.id, {
      exclude: ["fix.patch", "verify.sh"], // the worker's own uploads, not results
      required: VERIFY_RESULT_CODES.map((c) => `${c}.code`),
    });
    const final = await this.client.beta.sessions.retrieve(session.id);
    return {
      sessionId: session.id,
      status: drained.status,
      files,
      listCostUsd: listCostUsd(final.usage.list_cost),
      detail: drained.detail,
    };
  }

  async deleteSession(sessionId: string): Promise<void> {
    for await (const f of this.client.beta.files.list({
      scope_id: sessionId,
      betas: [MANAGED_AGENTS_BETA],
    })) {
      await this.client.beta.files.delete(f.id);
    }
    await this.client.beta.sessions.delete(sessionId);
  }

  /**
   * Streams events until the session goes idle for a reason other than `requires_action`, or
   * terminates. Unattended: any tool call paused for approval is denied. On every (re)connect
   * the event list is read too, so nothing that happened before the stream opened is missed.
   */
  private async drain(sessionId: string, signal: AbortSignal): Promise<DrainOutcome> {
    const seen = new Set<string>();
    let outcomeResult: string | null = null;
    let interrupted = false;
    const onAbort = () => {
      interrupted = true;
      void this.client.beta.sessions.events
        .send(sessionId, { events: [{ type: "user.interrupt" }] })
        .catch(() => {});
    };
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
    try {
      for (let attempt = 0; attempt <= MAX_RECONNECTS; attempt++) {
        const stream = await this.client.beta.sessions.events.stream(sessionId);
        const backlog: SessionEvent[] = [];
        for await (const e of this.client.beta.sessions.events.list(sessionId))
          backlog.push(e as SessionEvent);
        const handle = async (e: SessionEvent): Promise<DrainOutcome | null> => {
          const id = "id" in e && typeof e.id === "string" ? e.id : null;
          if (id !== null) {
            if (seen.has(id)) return null;
            seen.add(id);
          }
          if (e.type === "span.outcome_evaluation_end") outcomeResult = e.result;
          if (
            (e.type === "agent.tool_use" || e.type === "agent.mcp_tool_use") &&
            e.evaluated_permission === "ask"
          ) {
            await this.client.beta.sessions.events.send(sessionId, {
              events: [
                {
                  type: "user.tool_confirmation",
                  tool_use_id: e.id,
                  result: "deny",
                  deny_message: "Unattended run: this action is not allowed.",
                },
              ],
            });
          }
          if (e.type === "session.status_terminated")
            return { status: "error", outcomeResult, detail: "session terminated" };
          if (e.type === "session.status_idle") {
            const reason = e.stop_reason.type;
            if (reason === "requires_action") return null;
            if (interrupted) return { status: "interrupted", outcomeResult, detail: "interrupted" };
            if (reason === "budget_reached")
              return { status: "budget_exceeded", outcomeResult, detail: "session budget reached" };
            if (reason === "refusal")
              return {
                status: "refused",
                outcomeResult,
                detail: `refusal${e.stop_details ? `: ${JSON.stringify(e.stop_details)}` : ""}`,
              };
            if (reason === "retries_exhausted")
              return { status: "error", outcomeResult, detail: "model retries exhausted" };
            return {
              status: "completed",
              outcomeResult,
              detail: outcomeResult ? `outcome ${outcomeResult}` : "end_turn",
            };
          }
          return null;
        };
        for (const e of backlog) {
          const done = await handle(e);
          if (done) return done;
        }
        for await (const e of stream) {
          const done = await handle(e);
          if (done) return done;
        }
        // stream ended without a terminal event: reconnect (dedupe by id)
      }
      return { status: "error", outcomeResult, detail: "event stream kept dropping" };
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
  }

  /**
   * Downloads session outputs: only `names` (or all but `exclude`), polling until every
   * `required` file is listed. Outputs are indexed a few seconds after the session ends, while
   * the files the worker uploaded are listed at once, so "some files" is not "done" (first
   * live run: the verifier's results were missed this way).
   */
  private async outputs(
    sessionId: string,
    opts: { names?: string[]; exclude?: string[]; required: string[] },
  ): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (let attempt = 0; attempt < 8; attempt++) {
      for await (const f of this.client.beta.files.list({
        scope_id: sessionId,
        betas: [MANAGED_AGENTS_BETA],
      })) {
        const name = f.filename.split("/").pop() ?? f.filename;
        if (opts.names && !opts.names.includes(name)) continue;
        if (opts.exclude?.includes(name) || name in out) continue;
        const res = await this.client.beta.files.download(f.id);
        out[name] = await res.text();
      }
      if (opts.required.every((n) => n in out)) break;
      await this.sleep(1000 * Math.min(attempt + 1, 4));
    }
    return out;
  }
}
