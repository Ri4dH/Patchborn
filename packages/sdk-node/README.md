# @patchborn/node

Patchborn monitors Node.js web apps for request input that changes a SQL query, shell
command, file path or outbound URL. In block mode it stops the affected operation.
Run the SDK locally to inspect detections, or connect it to the Patchborn platform to
turn an incident into a proposed fix and regression test.

[Inspect a real fix PR](https://github.com/Ri4dH/patchborn-example/pull/1) for the sort parameter in an Express route, or
[watch the 30-second demo](https://github.com/Ri4dH/Patchborn/releases/download/v0.1.0-beta.0/patchborn-demo.mp4).
In the [fix-agent evaluation](https://github.com/Ri4dH/Patchborn/blob/7597c24b6544c415a434aea36457bd0fcc80e98b/tests/fix-eval/results/2026-12-11T00-09-44-645Z.md),
19 of 20 seeded cases passed both a hidden security test and the app’s own suite.

> Beta. Node.js 22.18+ or 24.11+. Express 4/5, `pg` 8, `mysql2` 3, `child_process`, `fs`,
> `http`/`https`/`fetch`.

## Quickstart (2 minutes)

```bash
npm install @patchborn/node@beta
```

Load the SDK before your app code:

```bash
# ES modules
node --import @patchborn/node/register server.js
# CommonJS
node -r @patchborn/node/register server.js
```

(or make `import "@patchborn/node/register"` / `require("@patchborn/node/register")` the
first line of your entry file).

Optional but recommended: render blocked requests as `403` instead of `500`:

```js
import { patchborn } from "@patchborn/node";
app.use(patchborn.expressErrorHandler()); // before your own error handler
```

That's it. Without a token the SDK runs **locally**: nothing leaves the process, every
detection is printed as one JSON line on stderr. Try it:

```bash
PATCHBORN_MODE=block node --import @patchborn/node/register server.js
curl "http://localhost:3000/users?sort=name;DROP%20TABLE%20users"   # → 403 if vulnerable
```

To connect to your self-hosted dashboard, set `PATCHBORN_TOKEN=pb_live_…` (from your app's
setup page) and `PATCHBORN_ENDPOINT` to your instance's API URL.

## Configuration

| Variable | Default | Meaning |
|----------|---------|---------|
| `PATCHBORN_TOKEN` | — | SDK token. Missing → local-only mode (stderr, no network) |
| `PATCHBORN_ENDPOINT` | — | Your Patchborn instance's API URL. Required with a token; without it the SDK stays local-only |
| `PATCHBORN_MODE` | from cloud, else `monitor` | `off`, `monitor` or `block` |
| `PATCHBORN_GIT_SHA` | auto-detected | Deployed commit |
| `PATCHBORN_DEBUG` | `false` | Verbose stderr logs |
| `PATCHBORN_DISABLE` | `false` | Kill switch: the SDK does nothing |

## API

```ts
import { patchborn } from "@patchborn/node";
patchborn.setUser({ id: "user_123" }); // only a salted hash is kept
patchborn.expressErrorHandler();       // 403 {"error":"blocked","requestId":…}
await patchborn.shutdown();            // flush events (serverless, tests)
patchborn.status();                    // mode, config version, counters

// background jobs, queue consumers, cron: check code against the untrusted payload
await patchborn.withInput("resize-image", job.data, () => resize(job.data));
```

Outside an HTTP request the SDK checks nothing unless the code runs inside `withInput`.

Blocked operations throw (or reject / call back with) `PatchbornBlockedError`
(`code: "PATCHBORN_BLOCKED"`).

## Production

Roll out in `monitor` first, then `block`: see
[docs/sdk-production.md](https://github.com/Ri4dH/Patchborn/blob/main/docs/sdk-production.md).
Versioning and what counts as public API:
[CONTRIBUTING.md](https://github.com/Ri4dH/Patchborn/blob/main/CONTRIBUTING.md#versioning-and-public-api-patchbornnode).

## Safety

- **Fails open**: any internal SDK error runs your original code unchanged.
- **Small**: two runtime dependencies (`require-in-the-middle`, `import-in-the-middle`);
  ~2 µs per database call without user input, well under 1 ms per request.
- **Private**: never sends request bodies, cookies or full headers; only the matched input
  snippet (≤ 256 chars, redacted) and the code location.
- **Declarative config**: the cloud can only send signed modes, allowlists and virtual
  patches, never code.

MIT licensed.
