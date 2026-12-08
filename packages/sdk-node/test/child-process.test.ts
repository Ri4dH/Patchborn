import type { IncomingMessage } from "node:http";
import { createRequire } from "node:module";
import { promisify } from "node:util";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/context/request-context.js";
import { shellDetector } from "../src/detectors/shell.js";
import { BLOCKED_CODE, isPatchbornBlockedError } from "../src/errors.js";
import { getState } from "../src/state.js";
import { isWrapped } from "../src/util/patch.js";
import { lastJson, runNode } from "./helpers/run-node.js";
import { installForTest, setMode } from "./helpers/sdk.js";

const { agent, events } = installForTest();
const cp = createRequire(import.meta.url)(
  "node:child_process",
) as typeof import("node:child_process");

const ATTACK = "readme.txt; echo pwned-$((6*7))";
const BENIGN = "readme.txt";
const req = (name: string) =>
  ({ url: "/convert", method: "POST", headers: {}, body: { name } }) as unknown as IncomingMessage;
function inRequest<T>(name: string, fn: () => T): T {
  return getState().als.run(createRequestContext(req(name), null), fn);
}

type Runner = (name: string) => Promise<string>;
const execCb: Runner = (name) =>
  inRequest(
    name,
    () =>
      new Promise((resolve, reject) => {
        cp.exec(`echo ${name}`, (err, stdout) => (err ? reject(err) : resolve(String(stdout))));
      }),
  );
const runners: Record<string, Runner> = {
  "exec (callback)": execCb,
  "exec (util.promisify)": (name) =>
    inRequest(name, () => promisify(cp.exec)(`echo ${name}`).then((r) => String(r.stdout))),
  execSync: (name) => inRequest(name, async () => String(cp.execSync(`echo ${name}`))),
  "execFile (shell: true)": (name) =>
    inRequest(
      name,
      () =>
        new Promise((resolve, reject) => {
          cp.execFile("echo", [name], { shell: true }, (err, stdout) =>
            err ? reject(err) : resolve(String(stdout)),
          );
        }),
    ),
  "execFileSync (shell: true)": (name) =>
    inRequest(name, async () => String(cp.execFileSync("echo", [name], { shell: true }))),
  "spawnSync (shell: true)": (name) =>
    inRequest(name, async () => String(cp.spawnSync("echo", [name], { shell: true }).stdout)),
  "spawn (shell: true)": (name) =>
    inRequest(
      name,
      () =>
        new Promise((resolve, reject) => {
          let out = "";
          try {
            const child = cp.spawn("echo", [name], { shell: true });
            child.stdout.on("data", (d: Buffer) => {
              out += d.toString();
            });
            child.on("close", () => resolve(out));
            child.on("error", reject);
          } catch (err) {
            reject(err);
          }
        }),
    ),
};

beforeEach(() => {
  events.length = 0;
  setMode(agent, "monitor");
  vi.restoreAllMocks();
});

describe.each(Object.keys(runners))("%s (M2.1)", (name) => {
  const run = runners[name] as Runner;

  it("benign: output unchanged, no detection", async () => {
    expect((await run(BENIGN)).trim()).toBe("readme.txt");
    expect(events).toEqual([]);
  });

  it("monitor: command runs, detection reported", async () => {
    expect(await run(ATTACK)).toContain("pwned-42");
    expect(events[0]).toMatchObject({
      detector: "shell_injection",
      decision: "detected",
      reason: "SHELL_METACHAR",
    });
  });

  it("block: command never runs, error in the call's convention", async () => {
    setMode(agent, "block");
    const err = await run(ATTACK).then(
      () => null,
      (e: unknown) => e,
    );
    expect(isPatchbornBlockedError(err)).toBe(true);
    expect((err as { code: string }).code).toBe(BLOCKED_CODE);
  });

  it("fail-open: a throwing detector lets the command run", async () => {
    setMode(agent, "block");
    vi.spyOn(shellDetector, "check").mockImplementation(() => {
      throw new Error("bug");
    });
    const before = agent.counters.internalErrors;
    expect(await run(ATTACK)).toContain("pwned-42");
    expect(agent.counters.internalErrors).toBeGreaterThan(before);
  });
});

describe("child_process wrapper identity", () => {
  it("keeps names, lengths and a working util.promisify.custom", () => {
    for (const fn of [
      "exec",
      "execSync",
      "execFile",
      "execFileSync",
      "spawn",
      "spawnSync",
    ] as const) {
      expect(isWrapped(cp[fn])).toBe(true);
      expect(cp[fn].name).toBe(fn);
    }
    expect(typeof (cp.exec as unknown as Record<symbol, unknown>)[promisify.custom]).toBe(
      "function",
    );
  });

  it("does not inspect spawn without a shell (argv heuristics are M6)", async () => {
    setMode(agent, "block");
    const out = await inRequest(
      ATTACK,
      () =>
        new Promise<string>((resolve) => {
          const child = cp.spawn("echo", [ATTACK]);
          let o = "";
          child.stdout.on("data", (d: Buffer) => {
            o += d.toString();
          });
          child.on("close", () => resolve(o));
        }),
    );
    expect(out.trim()).toBe(ATTACK);
    expect(events).toEqual([]);
  });

  it("ESM named imports of child_process see the wrappers", async () => {
    const run = await runNode(
      [
        "--import",
        "@patchborn/node/register",
        "--input-type=module",
        "-e",
        "import { exec, execSync } from 'node:child_process'; console.log(JSON.stringify([Symbol.for('patchborn.original') in exec, Symbol.for('patchborn.original') in execSync]));",
      ],
      {},
    );
    expect(run.code, run.stderr).toBe(0);
    expect(lastJson(run.stdout)).toEqual([true, true]);
  });
});
