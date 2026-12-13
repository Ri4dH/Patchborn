import { createRequire } from "node:module";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { isPatchbornBlockedError } from "../src/errors.js";
import { patchborn } from "../src/index.js";
import { installForTest, setMode } from "./helpers/sdk.js";

const { agent, events } = installForTest();
const fs = createRequire(import.meta.url)("node:fs") as typeof import("node:fs");
const read = (name: string) => {
  try {
    fs.readFileSync(join("/srv/jobs/uploads", name));
    return "read";
  } catch (e) {
    return isPatchbornBlockedError(e) ? "blocked" : "error";
  }
};

beforeEach(() => {
  events.length = 0;
  setMode(agent, "block");
});

describe("patchborn.withInput: code outside HTTP requests (jobs, queues, cron)", () => {
  it("checks sinks against the job payload", () => {
    const r = patchborn.withInput("resize-image", { name: "../../../etc/passwd" }, () =>
      read("../../../etc/passwd"),
    );
    expect(r).toBe("blocked");
    expect(events[0]).toMatchObject({
      detector: "path_traversal",
      input: { source: "body", path: "name" },
      route: { method: "JOB", path: "/jobs/resize-image" },
    });
  });

  it("without withInput, job code is not checked (no request context)", () => {
    expect(read("../../../etc/passwd")).not.toBe("blocked");
    expect(events).toEqual([]);
  });

  it("returns the callback's value, including promises, and passes errors through", async () => {
    expect(patchborn.withInput("j", { a: 1 }, () => 42)).toBe(42);
    await expect(patchborn.withInput("j", {}, async () => "ok")).resolves.toBe("ok");
    expect(() =>
      patchborn.withInput("j", {}, () => {
        throw new TypeError("app error");
      }),
    ).toThrow(TypeError);
  });

  it("fails open: a bad name or payload still runs the callback", () => {
    expect(patchborn.withInput(undefined as never, undefined, () => "ran")).toBe("ran");
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(patchborn.withInput("j", cyclic, () => "ran")).toBe("ran");
  });
});
