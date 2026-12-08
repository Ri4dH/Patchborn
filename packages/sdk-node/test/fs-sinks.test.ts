import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/context/request-context.js";
import { pathDetector } from "../src/detectors/path.js";
import { isPatchbornBlockedError } from "../src/errors.js";
import { getState } from "../src/state.js";
import { isWrapped } from "../src/util/patch.js";
import { lastJson, runNode } from "./helpers/run-node.js";
import { installForTest, setMode } from "./helpers/sdk.js";

const { agent, events } = installForTest();
const require = createRequire(import.meta.url);
const fs = require("node:fs") as typeof import("node:fs");
const fsp = require("node:fs/promises") as typeof import("node:fs/promises");

const root = mkdtempSync(join(tmpdir(), "pb-fs-"));
const uploads = join(root, "uploads");
mkdirSync(uploads);
mkdirSync(join(root, "private"));
writeFileSync(join(uploads, "readme.txt"), "hello");
writeFileSync(join(root, "private", "canary.txt"), "canary-private");
const ATTACK = "../private/canary.txt";
const BENIGN = "readme.txt";

const inRequest = <T>(name: string, fn: () => T): T =>
  getState().als.run(
    createRequestContext(
      {
        url: `/files?name=${encodeURIComponent(name)}`,
        method: "GET",
        headers: {},
      } as IncomingMessage,
      null,
    ),
    fn,
  );

type Runner = (name: string) => Promise<string>;
const target = (name: string) => join(uploads, name);
const runners: Record<string, Runner> = {
  "readFile (callback)": (n) =>
    inRequest(
      n,
      () =>
        new Promise((res, rej) => fs.readFile(target(n), "utf8", (e, d) => (e ? rej(e) : res(d)))),
    ),
  readFileSync: (n) => inRequest(n, async () => fs.readFileSync(target(n), "utf8")),
  "promises.readFile": (n) => inRequest(n, () => fsp.readFile(target(n), "utf8")),
  createReadStream: (n) =>
    inRequest(
      n,
      () =>
        new Promise((res, rej) => {
          try {
            let out = "";
            fs.createReadStream(target(n), "utf8")
              .on("data", (d) => {
                out += d;
              })
              .on("end", () => res(out))
              .on("error", rej);
          } catch (e) {
            rej(e);
          }
        }),
    ),
  "stat (callback)": (n) =>
    inRequest(
      n,
      () =>
        new Promise((res, rej) => fs.stat(target(n), (e, s) => (e ? rej(e) : res(String(s.size))))),
    ),
  "promises.copyFile (two paths)": (n) =>
    inRequest(n, async () => {
      const dest = join(uploads, `copy-${Math.random()}.txt`);
      await fsp.copyFile(target(n), dest);
      return fsp.readFile(dest, "utf8");
    }),
};

beforeEach(() => {
  events.length = 0;
  setMode(agent, "monitor");
  vi.restoreAllMocks();
});

describe.each(Object.keys(runners))("%s (M2.2)", (name) => {
  const run = runners[name] as Runner;

  it("benign: unchanged, no detection", async () => {
    expect(await run(BENIGN)).toMatch(/hello|^5$/);
    expect(events).toEqual([]);
  });

  it("monitor: traversal reported, file read", async () => {
    expect(await run(ATTACK)).toMatch(/canary-private|^14$/);
    expect(events[0]).toMatchObject({
      detector: "path_traversal",
      reason: "PATH_ESCAPE",
      decision: "detected",
    });
    expect(events).toHaveLength(1);
  });

  it("block: never touches the file, error in the call's convention", async () => {
    setMode(agent, "block");
    const err = await run(ATTACK).then(
      () => null,
      (e: unknown) => e,
    );
    expect(isPatchbornBlockedError(err)).toBe(true);
  });

  it("fail-open", async () => {
    setMode(agent, "block");
    vi.spyOn(pathDetector, "check").mockImplementation(() => {
      throw new Error("bug");
    });
    expect(await run(ATTACK)).toMatch(/canary-private|^14$/);
  });
});

describe("fs wrapper identity", () => {
  it("patches fs, fs/promises and keeps names", () => {
    for (const fn of [
      "readFile",
      "readFileSync",
      "createReadStream",
      "stat",
      "rename",
      "copyFileSync",
    ] as const) {
      expect(isWrapped(fs[fn])).toBe(true);
      expect(fs[fn].name).toBe(fn);
    }
    expect(isWrapped(fsp.readFile)).toBe(true);
    expect(fs.promises.readFile).toBe(fsp.readFile);
  });

  it("ESM named imports of fs and fs/promises see the wrappers", async () => {
    const run = await runNode([
      "--import",
      "@patchborn/node/register",
      "--input-type=module",
      "-e",
      "import { readFile } from 'node:fs'; import { readFile as rf } from 'node:fs/promises'; const k = Symbol.for('patchborn.original'); console.log(JSON.stringify([k in readFile, k in rf]));",
    ]);
    expect(run.code, run.stderr).toBe(0);
    expect(lastJson(run.stdout)).toEqual([true, true]);
  });
});
