import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
import { type ArgvOperation, checkArgv } from "../src/detectors/argv.js";
import type { UserInput } from "../src/inputs/types.js";
import { installForTest, setMode } from "./helpers/sdk.js";

const input = (value: string): UserInput => ({ source: "query", path: "file", value });
const run = (file: string, args: (v: string) => string[], v: string) =>
  checkArgv({ kind: "argv", file, args: args(v) } as ArgvOperation, [input(v)]);

const ATTACKS: [string, (v: string) => string[], string][] = [
  ["git", (v) => ["log", "--oneline", v], "--output=/tmp/pwned"],
  ["git", (v) => ["clone", v, "dir"], "--upload-pack=touch /tmp/x"],
  ["git", (v) => ["ls-remote", v], "--upload-pack=id"],
  ["git", (v) => ["fetch", v], "--receive-pack=id"],
  ["git", (v) => ["-c", "x=y", "log", v], "-ccore.sshCommand=id"],
  ["git", (v) => ["log", v], "--exec-path=/tmp"],
  ["git", (v) => ["grep", v, "HEAD"], "--open-files-in-pager=id"],
  ["tar", (v) => ["-cf", "out.tar", v], "--checkpoint-action=exec=id"],
  ["tar", (v) => ["-xf", v], "--to-command=id"],
  ["tar", (v) => ["-cf", "x.tar", v], "--use-compress-program=id"],
  ["ssh", (v) => [v, "uptime"], "-oProxyCommand=id"],
  ["ssh", (v) => ["-p", "22", v], "-o ProxyCommand=id"],
  ["scp", (v) => [v, "host:/tmp"], "-oProxyCommand=id"],
  ["curl", (v) => ["-s", v], "-o/tmp/pwned"],
  ["curl", (v) => [v, "https://example.com"], "--output=/etc/cron.d/x"],
  ["curl", (v) => ["-s", v], "--config=/tmp/evil"],
  ["wget", (v) => [v], "--output-document=/tmp/x"],
  ["wget", (v) => [v, "https://example.com"], "--post-file=/etc/passwd"],
  ["find", (v) => [".", "-name", v], "-exec"],
  ["find", (v) => [v, "-type", "f"], "-delete"],
  ["rsync", (v) => [v, "a", "b"], "-e sh -c id"],
  ["rsync", (v) => [v, "src", "dst"], "--rsync-path=id"],
  ["zip", (v) => ["out.zip", v], "-TT=id"],
  ["sendmail", (v) => [v], "-X/tmp/log"],
  ["convert", (v) => [v, "out.png"], "-write=/tmp/x"],
  ["ffmpeg", (v) => ["-i", v, "out.mp4"], "-filter_complex=x"],
  ["grep", (v) => [v, "file.txt"], "--file=/etc/shadow"],
  ["sort", (v) => [v, "data.txt"], "--compress-program=id"],
  ["less", (v) => [v], "-Oo"],
  ["node", (v) => [v], "--eval=require('child_process').execSync('id')"],
  ["python3", (v) => [v], "-cimport os"],
  ["$user", () => ["--version"], "/bin/sh"],
  ["sh", () => ["-c", "echo"], "sh"],
];

const BENIGN_VALUES = [
  "README.md",
  "src/index.ts",
  "photo 1.png",
  "a-b-c.txt",
  "my--file",
  "2026-12-09",
  "-5",
  "-1.5",
  "user@example.com",
  "https://example.com/x",
  "ünïcödé.txt",
  "x",
];
const BENIGN_CALLS: [string, (v: string) => string[]][] = [
  ["git", (v) => ["log", "--oneline", "--", v]],
  ["git", (v) => ["show", `HEAD:${v}`]],
  ["convert", (v) => [`uploads/${v}`, "-resize", "200x200", `thumbs/${v}`]],
  ["ffmpeg", (v) => ["-i", `in/${v}`, "out.mp4"]],
  ["tar", (v) => ["-cf", "out.tar", "--", v]],
  ["grep", (v) => ["-r", "--", v, "."]],
  ["curl", (v) => ["-s", "--", v]],
  ["head", (v) => ["-n", v, "file.txt"]],
  ["echo", (v) => [v]],
];

describe("argument injection: attacks (M6.5, ≥ 30)", () => {
  it("has ≥ 30 attacks", () => expect(ATTACKS.length).toBeGreaterThanOrEqual(30));
  it.each(ATTACKS)("%s %s", (file, args, v) => {
    const r =
      file === "$user"
        ? checkArgv({ kind: "argv", file: v, args: args(v) }, [input(v)])
        : run(file, args, v);
    expect(r?.reason).toBe("ARG_INJECTION");
  });
  it("rates known dangerous options high", () => {
    expect(run("git", (v) => ["log", v], "--upload-pack=id")?.severity).toBe("high");
    expect(run("ls", (v) => [v], "-la")?.severity).toBe("medium");
  });
});

describe("argument injection: benign (≥ 100)", () => {
  const vectors = BENIGN_CALLS.flatMap(([file, args]) =>
    BENIGN_VALUES.map((v) => [file, args, v] as const),
  );
  it("has ≥ 100 benign vectors", () => expect(vectors.length).toBeGreaterThanOrEqual(100));
  it.each(vectors)("%s with %s is fine", (file, args, v) => {
    // a request value after "--", inside a path, a plain operand or a negative number
    expect(run(file, args, v)).toBeNull();
  });
});

describe("argument injection in the running SDK: reported, never blocked", () => {
  it("execFile without a shell runs even in block mode, and the event says ARG_INJECTION", async () => {
    const { agent, events } = installForTest();
    setMode(agent, "block");
    events.length = 0;
    const server = createServer((req, res) => {
      const v = new URL(req.url ?? "/", "http://x").searchParams.get("file") ?? "";
      execFile("node", ["-e", "process.stdout.write('ran')", v], (err, out) =>
        res.end(err ? "error" : out),
      );
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    try {
      const res = await fetch(
        `http://127.0.0.1:${(server.address() as { port: number }).port}/?file=--inspect-port=0`,
      );
      expect(await res.text()).toBe("ran");
      expect(events[0]).toMatchObject({
        detector: "shell_injection",
        reason: "ARG_INJECTION",
        decision: "detected",
        sink: "child_process.execFile",
      });
    } finally {
      server.close();
      setMode(agent, "monitor");
    }
  });
});
