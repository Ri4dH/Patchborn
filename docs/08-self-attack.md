# 08 — Self-Attack (Milestone 6)

Between real attacks, Patchborn attacks the customer's **staging** environment to find
vulnerabilities before attackers do. Findings become incidents and flow into the same fix
pipeline.

## Safety rules (binding)

1. **Staging only.** Self-attack targets an environment explicitly marked `staging` with a
   `base_url`. Never production.
2. **Proof of ownership before every run.** The target must run the Patchborn SDK with a
   token for the same app (handshake below). No handshake → no attack traffic.
3. **Opt-in per environment**, with an explicit acknowledgement in the dashboard.
4. **Rate limited:** ≤ 5 requests/second, ≤ 5,000 requests per run, one run at a time per
   environment.
5. **Safe methods by default:** `GET` only. `POST/PUT/PATCH/DELETE` require a separate
   opt-in because they can mutate staging data.
6. **Non-destructive payloads:** detection-oriented payloads only (they prove the input
   reaches the sink with structure changed); no `DROP`, `rm`, or writes in payloads. The
   SDK in staging runs in `monitor` mode for probe traffic so the sink is reached and
   observed — but payloads are designed so execution is harmless.

## Ownership handshake

```
runner ──► GET {base_url}/  with header  X-Patchborn-Probe: <runId>.<nonce>.<hmac>
SDK    ──► sees header, verifies HMAC with probe key from its signed config,
           reports ProbeSeen{runId, nonce} in the next event flush (forced immediate flush)
cloud  ──► marks run "verified" if ProbeSeen arrives from an instance of this app
           within 30 s; otherwise aborts the run (status: ownership_unverified)
```
- `probe.nonceKeys` is delivered in `SdkConfig` (signed). HMAC = HMAC-SHA256(key,
  `runId.nonce`).
- Every probe request carries the header; the SDK tags resulting detections with
  `probeRunId`, so they are attributed to the run and never alert as real attacks.

## Attack plan generation

Inputs:
- **Route map** (`routes` table): method, template, param names observed in real traffic
  (names only — values are never stored).
- **Detector payload library** (`apps/worker/src/selfattack/payloads/*.ts`): canonical,
  harmless payloads per detector:
  - SQL: `'"`, `1 OR 1=1`, `x' AND '1'='1`, `name;--` (structure-changing, read-only)
  - Shell: `$(echo patchborn)`, `;echo patchborn`, `` `echo patchborn` ``
  - Path: `../patchborn-probe`, `..%2f..%2fpatchborn-probe`, `/etc/hostname`
  - SSRF: `http://127.0.0.1:1/patchborn`, `http://169.254.169.254/patchborn-probe`
- Optional **AI-tailored payloads** (Claude, Messages API, structured outputs): given the
  route template and parameter names, propose which params are likely to reach which
  sinks and in what encoding (JSON body vs query). Output validated against a Zod schema;
  payloads still come only from the library (the model chooses *where*, not *what*).

Plan = list of `{method, url, paramLocation, paramName, payloadId}`, capped by the rate
limits above.

## Execution

- Runner: `selfattack.run` pg-boss job in the worker; Node `fetch` with a per-request 5 s
  timeout; uses the original route templates with placeholder values for other params.
- Results: detections tagged with `probeRunId` arrive through normal ingest. The grouper
  opens incidents with `origin: "self_attack"` (separate copy in notifications:
  "Found before attackers did").
- Report per run: requests sent, routes covered, findings by detector, coverage gaps
  (routes never reached).

## Scheduling
Default weekly and after each new deployment detected on staging (new git SHA in
heartbeats), debounced to at most once per 6 hours.

## Non-goals
Authenticated crawling of complex flows, business-logic testing, exploitation beyond proof
of reachability, any testing of hosts without the SDK handshake.
