import type { IncomingMessage } from "node:http";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/context/request-context.js";
import { BLOCKED_CODE, isPatchbornBlockedError } from "../src/errors.js";
import { getState } from "../src/state.js";
import { isWrapped } from "../src/util/patch.js";
import { installForTest, requireCjs, setMode } from "./helpers/sdk.js";

// install before the driver is loaded so require-in-the-middle sees it
const { agent, events } = installForTest();
const Database = requireCjs("better-sqlite3") as typeof import("better-sqlite3");

let db: import("better-sqlite3").Database;
beforeAll(() => {
  db = new Database(":memory:");
  db.exec(
    "CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE api_keys (secret TEXT)",
  );
  db.exec(
    "INSERT INTO users (name) VALUES ('alice'), ('bob'), ('O''Brien'); INSERT INTO api_keys VALUES ('s3cret')",
  );
});
beforeEach(() => {
  events.length = 0;
  setMode(agent, "monitor");
});

const inRequest = <T>(sort: string, fn: () => T): T =>
  getState().als.run(
    createRequestContext(
      {
        url: `/users?sort=${encodeURIComponent(sort)}`,
        method: "GET",
        headers: {},
        query: { sort },
      } as unknown as IncomingMessage,
      null,
    ),
    fn,
  );
const usersSorted = (sort: string) => db.prepare(`SELECT name FROM users ORDER BY ${sort}`).all();
const ATTACK = "(SELECT secret FROM api_keys)";

describe("better-sqlite3 (Database.prototype.prepare / exec)", () => {
  it("is wrapped", () => {
    expect(isWrapped(Database.prototype.prepare)).toBe(true);
    expect(isWrapped(Database.prototype.exec)).toBe(true);
  });

  it("benign input runs and reports nothing", () => {
    expect(inRequest("name", () => usersSorted("name"))).toHaveLength(3);
    expect(events).toEqual([]);
  });

  it("monitor: the injection runs and is reported", () => {
    inRequest(ATTACK, () => usersSorted(ATTACK));
    expect(events[0]).toMatchObject({
      detector: "sql_injection",
      sink: "better-sqlite3.prepare",
      decision: "detected",
    });
  });

  it("block: prepare throws the blocked error; nothing is prepared", () => {
    setMode(agent, "block");
    let err: unknown = null;
    try {
      inRequest(ATTACK, () => usersSorted(ATTACK));
    } catch (e) {
      err = e;
    }
    expect(isPatchbornBlockedError(err)).toBe(true);
  });

  it("block: exec with an injected statement is blocked", () => {
    setMode(agent, "block");
    const v = "1; DROP TABLE users";
    expect(() => inRequest(v, () => db.exec(`DELETE FROM users WHERE id = ${v}`))).toThrow(
      expect.objectContaining({ code: BLOCKED_CODE }),
    );
    expect(db.prepare("SELECT count(*) AS n FROM users").get()).toEqual({ n: 3 });
  });

  it("parameters are safe: the value never reaches the SQL text", () => {
    setMode(agent, "block");
    const rows = inRequest("O'Brien", () =>
      db.prepare("SELECT id FROM users WHERE name = ?").all("O'Brien"),
    );
    expect(rows).toHaveLength(1);
    expect(events).toEqual([]);
  });
});
