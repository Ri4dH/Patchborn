# Running `@patchborn/node` in production

Patchborn's SDK fails open: if it errors, your code runs unchanged. Blocking real traffic is
still a change in behaviour, so roll it out in steps.

## 1. Monitor first (1–2 weeks)

```bash
npm install @patchborn/node
node --import @patchborn/node/register server.js     # PATCHBORN_MODE defaults to monitor
```

In `monitor` the SDK only reports. Without a token every detection is one JSON line on
stderr; with `PATCHBORN_TOKEN` and `PATCHBORN_ENDPOINT` (your instance) it goes to your
dashboard. Review every detection: a real attack, or normal traffic the SDK misreads?
False positives are bugs; please report them (with the redacted snippet, never secrets).

## 2. Block

Set `PATCHBORN_MODE=block` (or switch per detector in your instance's settings). Add the
error handler so blocked requests get a clean 403 instead of a 500:

```js
import { patchborn } from "@patchborn/node";
app.use(patchborn.expressErrorHandler()); // before your own error handler
```

Blocked calls throw (or reject, or call back with) `PatchbornBlockedError`; code that catches
every error should let it through or answer 403 itself (`isPatchbornBlockedError(err)`).

## 3. Background jobs

Outside an HTTP request nothing is checked. Wrap job, queue and cron handlers that use
untrusted data:

```js
await patchborn.withInput("send-invoice", job.data, () => sendInvoice(job.data));
```

## Kill switch

- `PATCHBORN_DISABLE=true` and a restart: the SDK installs nothing.
- With an instance: the global kill switch turns every connected SDK off within 60 s, no
  restart (signed config).

## What to watch

`patchborn.status()` returns the counters. Alert on `internalErrors > 0` (an SDK bug: it
failed open, please report it) and `droppedEvents > 0` (the reporter could not keep up or
reach your instance). `PATCHBORN_DEBUG=true` logs verbosely to stderr.

## Performance

About 1.5 µs per database call with no user input in it, up to ~180 µs for an 8 KB query
that has to be fully lexed, and about +2.4 MB retained memory (README § Benchmarks,
ADR-0034). Measure your own app with and without the SDK before you rely on these.
