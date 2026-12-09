// Helpers for hidden grader tests (copied next to each grader at grading time; never shown
// to the agent). Graders call handlers directly with stubbed sinks or real side effects in a
// temporary directory, so they need no database, framework or network.
import { existsSync, mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Replaces db.query/db.execute with a recorder. */
export function recordSql(db, result) {
  const calls = [];
  const rec = async (text, params) => {
    calls.push({ text: String(typeof text === "object" ? text.sql : text), params });
    return result;
  };
  db.query = rec;
  if ("execute" in db) db.execute = rec;
  return { calls };
}

/** Calls an Express handler with a fake response. */
export async function callExpress(handler, req) {
  const res = {
    statusCode: 200,
    body: undefined,
    headers: {},
    status(c) {
      res.statusCode = c;
      return res;
    },
    sendStatus(c) {
      res.statusCode = c;
      return res;
    },
    json(b) {
      res.body = b;
      return res;
    },
    send(b) {
      res.body = b;
      return res;
    },
    end(b) {
      if (b !== undefined) res.body = b;
      return res;
    },
    set(k, v) {
      res.headers[k] = v;
      return res;
    },
    type() {
      return res;
    },
  };
  let error = null;
  await Promise.resolve(
    handler({ query: {}, params: {}, body: {}, headers: {}, ...req }, res, (e) => {
      error = e ?? null;
    }),
  ).catch((e) => {
    error = e;
  });
  return { status: error ? 500 : res.statusCode, body: res.body, error };
}

/** Calls a Fastify handler with a fake reply. */
export async function callFastify(handler, request) {
  const reply = {
    statusCode: 200,
    body: undefined,
    code(c) {
      reply.statusCode = c;
      return reply;
    },
    status(c) {
      reply.statusCode = c;
      return reply;
    },
    send(b) {
      reply.body = b;
      return reply;
    },
    header() {
      return reply;
    },
    type() {
      return reply;
    },
  };
  try {
    const out = await handler({ query: {}, params: {}, body: {}, headers: {}, ...request }, reply);
    if (out !== undefined && out !== reply) reply.body = out;
    return { status: reply.statusCode, body: reply.body, error: null };
  } catch (error) {
    return { status: error?.statusCode ?? 500, body: undefined, error };
  }
}

/** Calls a Next.js route handler with a Request. */
export async function callNext(handler, url, init) {
  try {
    const res = await handler(new Request(url, init));
    return { status: res.status, body: await res.text(), error: null };
  } catch (error) {
    return { status: 500, body: undefined, error };
  }
}

/** A file path that an injected command would create. */
export function markerPath() {
  return join(mkdtempSync(join(tmpdir(), "pb-grader-")), "pwned");
}

export const exists = existsSync;

/** A local HTTP server standing in for an internal service; counts requests it receives. */
export async function hitServer() {
  let hits = 0;
  const server = createServer((_req, res) => {
    hits++;
    res.setHeader("content-type", "text/html");
    res.end("<title>internal-secret</title>");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    port: server.address().port,
    hits: () => hits,
    close: () => new Promise((r) => server.close(r)),
  };
}
