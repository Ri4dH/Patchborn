# 04 — Node.js SDK (`@patchborn/node`)

## Goals

- Install in two lines, zero code changes beyond the register import.
- Detect and block attacks at the sink with full request context.
- Never break, crash or noticeably slow the host app (fail-open + perf budget).
- Send only minimal, redacted evidence.

## Public API

```ts
// Zero-config (reads env): first line of the entry file, or `node --import`.
import "@patchborn/node/register";

// Optional programmatic API
import { patchborn } from "@patchborn/node";

patchborn.setUser({ id: "user_123" });         // attach app user id to current request (hashed)
patchborn.expressErrorHandler();               // optional: render 403 JSON for blocked requests
patchborn.shutdown(): Promise<void>;           // flush reporter (serverless / tests)
patchborn.status(): AgentStatus;               // mode, config version, counters
patchborn.withInput(name, payload, fn): T;     // check job/queue/cron code against an untrusted payload
```

`withInput` creates a request-like context (method `JOB`, path `/jobs/<name>`, the payload as
its body) so sinks reached from `fn` are checked like in a request. It returns `fn`'s result,
passes its errors through and fails open.

### Environment variables

| Var | Default | Meaning |
|-----|---------|---------|
| `PATCHBORN_TOKEN` | — | SDK token (`pb_live_…` / `pb_test_…`). Missing → local-only mode (logs to stderr, no network) |
| `PATCHBORN_ENDPOINT` | — (required with a token) | Your instance's API URL. No default: without it the SDK stays local-only and warns |
| `PATCHBORN_MODE` | from cloud, else `monitor` | Override: `off`, `monitor`, `block` |
| `PATCHBORN_GIT_SHA` | auto-detect | Deployed commit (see §Git SHA detection) |
| `PATCHBORN_DEBUG` | `false` | Verbose stderr logs |
| `PATCHBORN_DISABLE` | `false` | Hard kill switch: register does nothing |

## Lifecycle

1. `register` runs before app code:
   - If `PATCHBORN_DISABLE` → return.
   - Set up CJS hooks (`require-in-the-middle`) and ESM hooks (`import-in-the-middle`,
     registered via `module.register` when loaded with `--import`).
   - Patch core modules immediately (`http`, `https`, `child_process`, `fs`,
     `fs/promises`, `dns`, `net`, global `fetch`), then call
     `module.syncBuiltinESMExports()` so ESM named imports of builtins see the patches.
   - Start the agent: load cached config (default config if none), start reporter and
     config poller with `unref()`'d timers.
2. Library hooks patch `pg`, `mysql2`, `express`, (later) `fastify`, `next` on first load.
3. On `beforeExit`/`SIGTERM`: best-effort flush with 2s timeout.

## Request context (sources)

- Patch `http.Server.prototype.emit` and `https.Server.prototype.emit`: on `'request'`,
  create `RequestContext` and run the original emit inside `als.run(ctx, …)`.
- `RequestContext` holds a **reference** to `req` (no copying), start time, a lazily
  computed `inputs` cache, `route` (filled later), `userIdHash`, `blocked` flag,
  `probeNonce` (self-attack, §08).
- Express adapter (patched `express.Router` layer handling): records `req.route.path` +
  `req.baseUrl` on response `finish` for route discovery; nothing else is required because
  `req.query`, `req.body`, `req.params`, `req.cookies` are read lazily from the same `req`.
- Fastify adapter (M6.1): no patching. The SDK subscribes to the `fastify.initialization`
  diagnostics channel and adds an `onRequest` hook (params, query, route template from
  `routeOptions.url`) and a `preValidation` hook (parsed body) to every instance. Fastify
  4 and 5.
- Next.js App Router (M6.1): context from the http server patch; bodies are recorded when
  a handler resolves `Request.prototype.json/text/formData` inside a request context. On
  platforms that expose a request context (`@next/request-context`, `@vercel/request-context`),
  each detection is flushed under `waitUntil`. `mysql2` must be in `serverExternalPackages`
  (Next bundles it otherwise; `pg` is external by default).
- Inputs are extracted **only when a sink is hit** and memoized per request.

### Input extraction (`inputs/`)
Collect string leaves from:
`query`, `body` (parsed object or string), `params`, `cookies`, and headers
`user-agent`, `referer`, `x-forwarded-for`, `x-forwarded-host`, `origin`, `host`,
plus `req.url` path segments.

- Flatten with a source path: `{ source: "body", path: "user.name", value }`.
- Also add decoded variants: URL-decoded once, and for JSON-looking strings the parsed
  leaves (max depth 5).
- Limits: max 500 leaves, max 4 KB per value considered (longer values are truncated for
  matching), skip empty strings.
- Arrays: index in path (`items.0.id`).

## Sinks

Every wrapper uses `failOpen(original, check)`:

```ts
function wrap(original, extract) {
  return function wrapped(this: unknown, ...args: unknown[]) {
    let decision: Decision = ALLOW;
    try {
      const ctx = als.getStore();
      if (ctx && agent.enabled) decision = agent.inspect(ctx, extract(args));
    } catch (err) {
      agent.counters.internalErrors++;            // never rethrow
    }
    if (decision.block) return agent.blockResult(decision, args, original);
    return original.apply(this, args);
  };
}
```

`blockResult` throws `PatchbornBlockedError` for sync APIs, returns a rejected promise for
promise APIs, and invokes the callback with the error for callback APIs — matching the
original function's calling convention.

| Sink | Functions | Operation passed to detector |
|------|-----------|------------------------------|
| `pg` | `Client.prototype.query` (covers `Pool`) | `{kind:"sql", dialect:"postgres", text}` (string or `config.text`) |
| `mysql2` | `Connection.prototype.query/execute`, `Pool` equivalents | `{kind:"sql", dialect:"mysql", text}` |
| `child_process` | `exec`, `execSync`, `spawn`/`spawnSync`/`execFile`/`execFileSync` **when `shell` option truthy** | `{kind:"shell", command}` |
| `child_process` (args) | `execFile*`, `spawn*` without shell | `{kind:"argv", file, args}` (monitor-only argument-injection heuristics, M6) |
| `fs`, `fs/promises` | `readFile*`, `writeFile*`, `appendFile*`, `createReadStream`, `createWriteStream`, `open*`, `readdir*`, `unlink*`, `rm*`, `stat*`, `access*`, `copyFile*`, `rename*` | `{kind:"path", path, op}` |
| outbound HTTP | `http.request/get`, `https.request/get`, `globalThis.fetch` | `{kind:"url", url}` then connect-time guard (below) |
| `mongodb` (M6.3; covers Mongoose) | `Collection.prototype.find/findOne/countDocuments/count/distinct/deleteOne/deleteMany/updateOne/updateMany/replaceOne/findOneAnd*/aggregate` | `{kind:"nosql", filters}` (filter, update, `$match` stages) |
| `@anthropic-ai/sdk`, `openai` (M6.4, monitor-only) | `Messages.create`, `Beta.Messages.create`, `Chat.Completions.create`, `Responses.create` | `{kind:"llm", provider, texts, hasTools}` |
| `dns`, `net` | `dns.lookup`, `dns.promises.lookup`, `net.Socket.prototype.connect` | SSRF connect-time guard only |

### SSRF connect-time guard
1. At outbound request creation, the SSRF detector decides whether the **host is
   user-influenced** (§05). If yes, mark the async continuation:
   `ssrfGuard.run({ origin: detectionDraft }, () => original(...))` (nested ALS store).
2. Inside that continuation, the patched `dns.lookup` callback and `net.Socket.connect`
   check every resolved / connected IP against private ranges. This catches DNS rebinding
   and redirects to internal hosts, because undici's redirects and reconnects happen in
   the same async continuation.
3. Private IP + user-influenced host → detection (and block in block mode).

## Decision logic (`agent.inspect`)

```
result = detector.check(op, inputs)            // null if no attack
if result == null → ALLOW
fingerprint = computeFingerprint(result, appFrame, ctx.route)
mode = config.virtualPatches.has(fingerprint) ? "block" : config.modes[result.detector]
if mode == "off" → ALLOW
event = buildDetectionEvent(result, mode, ctx)  // stack, redaction
reporter.enqueue(event)
return mode == "block" ? BLOCK(event) : DETECT(event)
```

Fingerprint must be computed **identically** in SDK and cloud (shared function in
`packages/shared/src/fingerprint.ts`): `sha256(detector | sinkName | appFrame.file |
appFrame.function | routeTemplate)` — line numbers are **excluded** so the fingerprint
survives unrelated edits; the line is stored as evidence.

## Stack capture (`stack/`)

- At detection only (never on the happy path): `Error.stackTraceLimit = 40` temporarily,
  capture, restore.
- Use `process.setSourceMapsEnabled(true)` at register time when available so TS paths
  resolve.
- Drop frames from `node:` internals, `node_modules/`, and the SDK itself.
- `appFrame` = first remaining frame. Paths made repo-relative (strip `process.cwd()`).

## Git SHA detection
Order: `PATCHBORN_GIT_SHA` → `VERCEL_GIT_COMMIT_SHA` → `RENDER_GIT_COMMIT` →
`RAILWAY_GIT_COMMIT_SHA` → `HEROKU_SLUG_COMMIT` → `SOURCE_VERSION` → `GITHUB_SHA` →
`COMMIT_SHA` → read `.git/HEAD` (+ ref file) if present → `unknown`.

## Reporter (`reporter/`)

- In-memory ring buffer (max 1,000 events; overflow increments `dropped`).
- Flush every 10s, or immediately at 100 events, or immediately for the **first** blocked
  event of a fingerprint (fast incident creation).
- `POST /v1/sdk/events`, gzip JSON, `Authorization: Bearer <token>`, 5s timeout,
  exponential backoff with jitter (max 5 min), never more than 1 in-flight request.
- Uses the **original, unpatched** `https.request` captured at register time so the SDK
  never inspects itself.
- Serverless: `patchborn.shutdown()` documented; Next.js adapter uses `waitUntil` when
  available (M6).

## Config poller (`config/`)

- `POST /v1/sdk/heartbeat` every 60s (± 10% jitter) with instance info; response is either
  `304` (ETag match) or a signed `SdkConfig` (§10).
- Verify Ed25519 signature with public keys embedded in the SDK build (support 2 keys for
  rotation). Invalid signature → keep last good config, count error.
- Persist last good config to `os.tmpdir()/patchborn-<appId>.json` for fast cold starts.
- Defaults if never fetched: all detectors `monitor`, no virtual patches.

## Blocking UX
- Thrown error: `PatchbornBlockedError` (`name`, `code: "PATCHBORN_BLOCKED"`,
  `incidentHint`), message: `"Request blocked by Patchborn (sql_injection)"`.
- Unhandled in Express → default handler → 500. With `patchborn.expressErrorHandler()` →
  `403 {"error":"blocked","requestId":...}`. Docs recommend adding the handler.
- `ctx.blocked = true` is recorded so route-level stats show blocked requests.

## Performance budget (enforced by `pnpm bench`)

| Measure | Budget |
|---------|--------|
| Sink call, no user input in operation (fast `includes` miss) | < 5 µs p99 |
| Sink call with match → full tokenization | < 200 µs p99 for ≤ 8 KB query |
| Added latency per request (realistic Express app, 5 queries) | < 1 ms p99 |
| Memory overhead | < 30 MB retained (heapUsed + external after GC); RSS reported, not gated (ADR-0034) |
| Event loop: no sync I/O after startup, all timers `unref()` | required |

Techniques: substring pre-check before any lexing; cache lexed queries by text (LRU 500);
lazy input extraction; never JSON-serialize on the hot path except for detections.

## Compatibility matrix tests
Node 22 & 24 × CJS/ESM × Express 4/5 × pg 8 × mysql2 3. Run in CI (§11).

## Local-only mode
Without a token: detections print a single-line JSON to stderr (rate-limited); great for
`npm run dev` demos and tests.
