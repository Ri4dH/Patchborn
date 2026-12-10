import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import type { FixAgentConfig } from "../src/fix/config.js";
import { listCostUsd, ManagedAgentsRunner, usdToCents } from "../src/fix/managed-agents-runner.js";
import type { FixJobInput } from "../src/fix/runner.js";

const config: FixAgentConfig = {
  FIXER_AGENT_ID: "agent_fixer",
  FIXER_AGENT_VERSION: 7,
  VERIFIER_AGENT_ID: "agent_verifier",
  VERIFIER_AGENT_VERSION: 3,
  FIX_ENVIRONMENT_ID: "env_fix",
  FIX_BUDGET_USD: 4,
  VERIFY_BUDGET_USD: 1,
};

type Ev = Record<string, unknown> & { type: string };
async function* iter<T>(items: T[]): AsyncGenerator<T> {
  for (const i of items) yield i;
}

/** Fake Anthropic client covering the calls the runner makes; records them. */
function fakeClient(script: {
  backlog?: Ev[];
  streams: Ev[][];
  outputs?: Record<string, string>;
  /** Names returned by successive files.list calls (indexing lag); default: all outputs. */
  listings?: string[][];
  listCostCents?: string;
}) {
  const calls: { op: string; args: unknown }[] = [];
  let streamNo = 0;
  let listNo = 0;
  const outputs = script.outputs ?? {};
  const client = {
    beta: {
      files: {
        upload: async (p: { file: { name?: string } }) => {
          calls.push({ op: "files.upload", args: p.file.name });
          return { id: `file_${p.file.name}` };
        },
        list: (p: unknown) => {
          calls.push({ op: "files.list", args: p });
          const names = script.listings
            ? (script.listings[Math.min(listNo++, script.listings.length - 1)] ?? [])
            : Object.keys(outputs);
          return iter(names.map((n) => ({ id: `out_${n}`, filename: n })));
        },
        download: async (id: string) => new Response(outputs[id.replace("out_", "")] ?? ""),
        delete: async (id: string) => {
          calls.push({ op: "files.delete", args: id });
        },
      },
      sessions: {
        create: async (p: unknown) => {
          calls.push({ op: "sessions.create", args: p });
          return { id: "sesn_1", status: "running" };
        },
        retrieve: async () => ({
          usage: { list_cost: { amount: script.listCostCents ?? "212", currency: "USD" } },
          outcome_evaluations: [],
        }),
        delete: async (id: string) => {
          calls.push({ op: "sessions.delete", args: id });
        },
        events: {
          stream: async () => iter(script.streams[streamNo++] ?? []),
          list: () => iter(streamNo <= 1 ? (script.backlog ?? []) : []),
          send: async (_id: string, p: unknown) => {
            calls.push({ op: "events.send", args: p });
          },
        },
      },
    },
  };
  return { client: client as unknown as Anthropic, calls };
}

const input: FixJobInput = {
  incidentId: "inc_1",
  attemptNo: 1,
  repo: {
    fullName: "acme/shop",
    sha: "abc1234",
    readToken: "ghs_readonly",
    mountPath: "/workspace/shop",
  },
  files: { incidentJson: "{}", playbookMd: "# playbook" },
  outcome: { description: "Fix it", rubric: "1. patch applies", maxIterations: 3 },
};
const idle = (type: string, id = "e_idle"): Ev => ({
  type: "session.status_idle",
  id,
  stop_reason: { type },
  stop_details: null,
});
const noSleep = async () => {};

describe("ManagedAgentsRunner.runFix (M4.3)", () => {
  it("creates a pinned, budgeted session with the read-only repo, bundle files and an outcome", async () => {
    const { client, calls } = fakeClient({
      streams: [
        [{ type: "span.outcome_evaluation_end", id: "e1", result: "satisfied" }, idle("end_turn")],
      ],
      outputs: { "fix.patch": "diff --git a/x b/x", "report.json": '{"status":"fixed"}' },
    });
    const r = await new ManagedAgentsRunner(client, config, noSleep).runFix(input, {
      budgetUsd: 4,
      signal: new AbortController().signal,
    });
    const create = calls.find((c) => c.op === "sessions.create")?.args as Record<string, unknown>;
    expect(create.agent).toEqual({ type: "agent", id: "agent_fixer", version: 7 });
    expect(create.environment_id).toBe("env_fix");
    expect(create.budget).toEqual({
      type: "limit",
      max_list_cost: { amount: "400", currency: "USD" },
    });
    expect(create.resources).toEqual([
      {
        type: "github_repository",
        url: "https://github.com/acme/shop",
        authorization_token: "ghs_readonly",
        mount_path: "/workspace/shop",
        checkout: { type: "commit", sha: "abc1234" },
      },
      { type: "file", file_id: "file_incident.json", mount_path: "/incident.json" },
      { type: "file", file_id: "file_playbook.md", mount_path: "/playbook.md" },
    ]);
    expect(create.initial_events).toEqual([
      {
        type: "user.define_outcome",
        description: "Fix it",
        rubric: { type: "text", content: "1. patch applies" },
        max_iterations: 3,
      },
    ]);
    expect(r).toMatchObject({
      status: "completed",
      outcomeResult: "satisfied",
      patch: "diff --git a/x b/x",
      report: '{"status":"fixed"}',
      listCostUsd: 2.12,
      agentVersion: 7,
    });
    expect(JSON.stringify(calls)).not.toMatch(/agents\.create|environments\.create/);
  });

  it("denies tool calls paused for approval (unattended) and keeps draining", async () => {
    const { client, calls } = fakeClient({
      streams: [
        [
          { type: "agent.tool_use", id: "tu_1", evaluated_permission: "ask" },
          idle("requires_action", "e_ra"),
          idle("end_turn", "e_done"),
        ],
      ],
    });
    const r = await new ManagedAgentsRunner(client, config, noSleep).runFix(input, {
      budgetUsd: 4,
      signal: new AbortController().signal,
    });
    expect(calls.find((c) => c.op === "events.send")?.args).toEqual({
      events: [
        {
          type: "user.tool_confirmation",
          tool_use_id: "tu_1",
          result: "deny",
          deny_message: "Unattended run: this action is not allowed.",
        },
      ],
    });
    expect(r.status).toBe("completed");
  });

  it("handles events that happened before the stream opened (backlog) once", async () => {
    const { client, calls } = fakeClient({
      backlog: [{ type: "agent.tool_use", id: "tu_early", evaluated_permission: "ask" }],
      streams: [
        [{ type: "agent.tool_use", id: "tu_early", evaluated_permission: "ask" }, idle("end_turn")],
      ],
    });
    await new ManagedAgentsRunner(client, config, noSleep).runFix(input, {
      budgetUsd: 4,
      signal: new AbortController().signal,
    });
    expect(calls.filter((c) => c.op === "events.send")).toHaveLength(1);
  });

  it.each([
    ["budget_reached", "budget_exceeded"],
    ["refusal", "refused"],
    ["retries_exhausted", "error"],
  ])("maps stop_reason %s to %s", async (reason, status) => {
    const { client } = fakeClient({ streams: [[idle(reason)]] });
    expect(
      (
        await new ManagedAgentsRunner(client, config, noSleep).runFix(input, {
          budgetUsd: 4,
          signal: new AbortController().signal,
        })
      ).status,
    ).toBe(status);
  });

  it("reconnects when the stream drops and dedupes events", async () => {
    const { client } = fakeClient({
      streams: [
        [{ type: "agent.message", id: "m1", content: [] }],
        [{ type: "agent.message", id: "m1", content: [] }, idle("end_turn")],
      ],
    });
    expect(
      (
        await new ManagedAgentsRunner(client, config, noSleep).runFix(input, {
          budgetUsd: 4,
          signal: new AbortController().signal,
        })
      ).status,
    ).toBe("completed");
  });

  it("interrupts on abort", async () => {
    const ac = new AbortController();
    const { client, calls } = fakeClient({
      streams: [[{ type: "agent.message", id: "m1", content: [] }, idle("end_turn")]],
    });
    ac.abort();
    const r = await new ManagedAgentsRunner(client, config, noSleep).runFix(input, {
      budgetUsd: 4,
      signal: ac.signal,
    });
    expect(r.status).toBe("interrupted");
    expect(
      calls.some(
        (c) => c.op === "events.send" && JSON.stringify(c.args).includes("user.interrupt"),
      ),
    ).toBe(true);
  });
});

describe("verification and retention", () => {
  it("runs the verifier with patch + script and downloads every output", async () => {
    const { client, calls } = fakeClient({
      streams: [[idle("end_turn")]],
      outputs: { "before.code": "1\n", "after.code": "0\n", "after.log": "ok" },
    });
    const r = await new ManagedAgentsRunner(client, config, noSleep).runVerification(
      { ...input, patch: "diff", verifySh: "#!/bin/bash" },
      { budgetUsd: 1 },
    );
    const create = calls.find((c) => c.op === "sessions.create")?.args as Record<string, unknown>;
    expect(create.agent).toEqual({ type: "agent", id: "agent_verifier", version: 3 });
    expect(r.files).toEqual({ "before.code": "1\n", "after.code": "0\n", "after.log": "ok" });
  });

  it("waits for the result files: uploads are listed first, results after a lag (first live run)", async () => {
    const codes = [
      "setup",
      "install",
      "baseline",
      "apply-test",
      "before",
      "apply",
      "after-single",
      "after",
    ];
    const results = Object.fromEntries(codes.map((c) => [`${c}.code`, "0\n"]));
    const { client } = fakeClient({
      streams: [[idle("end_turn")]],
      outputs: { ...results, "fix.patch": "diff", "verify.sh": "#!/bin/bash" },
      listings: [
        ["fix.patch", "verify.sh"],
        ["fix.patch", "verify.sh", ...Object.keys(results)],
      ],
    });
    const r = await new ManagedAgentsRunner(client, config, noSleep).runVerification(
      { ...input, patch: "diff", verifySh: "#!/bin/bash" },
      { budgetUsd: 1 },
    );
    expect(r.files).toEqual(results); // all eight codes; the worker's own uploads are not results
  });

  it("deletes the session's files and the session", async () => {
    const { client, calls } = fakeClient({ streams: [], outputs: { "fix.patch": "x" } });
    await new ManagedAgentsRunner(client, config, noSleep).deleteSession("sesn_1");
    expect(calls.filter((c) => c.op !== "files.list").map((c) => c.op)).toEqual([
      "files.delete",
      "sessions.delete",
    ]);
  });

  it("converts money in minor units", () => {
    expect(usdToCents(4)).toBe("400");
    expect(usdToCents(0.001)).toBe("1");
    expect(listCostUsd({ amount: "250" })).toBe(2.5);
  });
});
