# ADR-0009: SSRF guard design

- Status: accepted
- Date: 2026-12-08

## Context
docs/04/05 describe SSRF detection at request creation plus a connect-time guard using
`dns.lookup` and `net.Socket.prototype.connect` inside a nested AsyncLocalStorage. Building
it (M2.3) required a few concrete choices.

## Decision
1. **User influence ignores header inputs.** `Host`, `X-Forwarded-Host`, `Referer` and
   `Origin` normally contain the app's own domain; counting them would arm the guard (and
   flag private resolution) whenever an app calls its own domain, which commonly resolves
   to a private load balancer. Query, body, params, cookies and URL path inputs count.
2. **Request creation** (`http(s).request/get`, global `fetch`): parse with WHATWG `URL`;
   private IP literals and forbidden names (`localhost`, `*.localhost`, `metadata`,
   `metadata.google.internal`) are decided immediately. Allowlisted hosts (`exact` or
   `*.suffix`) are skipped. Other user-influenced hostnames arm the guard.
3. **Connect time**: the guard checks (a) `dns.lookup` / `dns.promises.lookup` results and
   (b) every `net.Socket#connect` — IP literals directly, hostnames via the socket's
   `lookup` event, which fires after DNS and before the TCP connect. This also covers
   redirects and reconnects made in the same async continuation, and DNS rebinding.
   Blocking destroys the socket with `PatchbornBlockedError`; `fetch` then rejects with
   `TypeError("fetch failed", { cause })`, so `expressErrorHandler` looks through `cause`.
4. Stack frames are captured when the guard is armed (request creation) and reused for the
   connect-time event, so the fingerprint points at app code rather than DNS callbacks.
5. `globalThis.fetch` is replaced by a non-enumerable data property (it can be a lazy
   accessor, which `wrapMethod` never patches).

## Consequences
- Example `/preview` exploit is detected and blocked; a DNS-stub test proves rebinding is
  caught at connect time.
- A keep-alive socket opened while the guard allowed it can be reused without a new check;
  in block mode the first unsafe connect never succeeds, so there is nothing to reuse.
- Apps that build outbound URLs from the `Host` header (host-header injection) are not
  covered; revisit with a dedicated rule if customers need it.
