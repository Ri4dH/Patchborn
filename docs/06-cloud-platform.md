# 06 — Cloud Platform (`apps/api`, `apps/worker`, `apps/dashboard`, `packages/db`)

## Data model

### Tenancy and identity
| Table | Key columns |
|-------|-------------|
| `orgs` | `id`, `name`, `plan`, `stripe_customer_id`, `created_at` |
| `users` | `id`, `github_id`, `email`, `name` |
| `memberships` | `org_id`, `user_id`, `role` (`owner`,`admin`,`member`) |
| `apps` | `id`, `org_id`, `name`, `framework`, `repo_full_name`, `github_installation_id`, `default_branch`, `settings jsonb` |
| `environments` | `id`, `app_id`, `org_id`, `name` (`production`,`staging`), `base_url` (staging, for self-attack) |
| `sdk_tokens` | `id`, `org_id`, `environment_id`, `prefix`, `hash` (sha256), `created_at`, `revoked_at`, `last_used_at` |

### Event store (event sourcing for state that matters)
```sql
CREATE TABLE domain_events (
  id            text PRIMARY KEY,           -- ulid
  org_id        text NOT NULL,
  stream_type   text NOT NULL,              -- 'incident' | 'virtual_patch' | 'fix_attempt'
  stream_id     text NOT NULL,
  version       int  NOT NULL,              -- per-stream, starts at 1
  type          text NOT NULL,              -- see docs/10
  payload       jsonb NOT NULL,
  actor         text NOT NULL,              -- 'system' | 'user:<id>' | 'sdk' | 'agent'
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (stream_type, stream_id, version)  -- optimistic concurrency
);
```
- Appends go through `EventStore.append(stream, expectedVersion, events[])` in a
  transaction that also updates projections (synchronous projection — simple and
  consistent for our volume).
- Projections can be rebuilt from scratch by `scripts/rebuild-projections.ts`.

### Projections
| Table | Purpose |
|-------|---------|
| `incidents` | `id, org_id, app_id, environment_id, fingerprint, detector, severity, status, route, sink, app_frame jsonb, first_seen, last_seen, detection_count, blocked_count, current_fix_attempt_id, pr_url` — unique `(environment_id, fingerprint)` where status not in (`resolved`,`ignored`) |
| `fix_attempts` | `id, incident_id, attempt_no, status, session_id, cost_usd, patch_sha256, pr_number, failure_reason, started_at, finished_at` |
| `virtual_patches` | `id, environment_id, fingerprint, detector, status (active/lifted), reason, created_at, lifted_at` |
| `instances` | `id (sdk instance id), environment_id, hostname_hash, node_version, sdk_version, git_sha, mode, config_version, last_heartbeat_at, counters jsonb` |
| `routes` | `environment_id, method, template, param_names[], last_seen, hit_count` (route map) |

### High-volume table (not event-sourced)
`detections`: raw SDK detection events, **partitioned by month**, retention by plan
(7/30/90 days) via a daily job dropping old partitions / deleting rows.

### Row-level security
Every tenant table has `org_id` and an RLS policy
`USING (org_id = current_setting('app.org_id'))`. The API sets
`SET LOCAL app.org_id = $1` per transaction from the authenticated principal. Workers set
it per job. Migrations run as a role that bypasses RLS; the app role does not.

## Incident state machine

```
            ┌───────────── IncidentIgnored ───────────► ignored
            │
 (new fp) ──► open ──FixAttemptStarted──► fixing ──PullRequestOpened──► fix_proposed
              ▲  ▲                          │                               │
              │  └──FixAttemptFailed (n<2)──┘                         PullRequestMerged
              │                             │ FixAttemptFailed (n=2)        ▼
              │                             ▼                          fix_merged
              │                        needs_human                          │
              │                                                    FixDeployed (heartbeat SHA
              │                                                    contains merge commit)
              │                                                             ▼
              │                                                         verifying
              │                                                             │ quiet period, no
              │                                                             │ detections
              └──── IncidentReopened (detection after resolved) ◄─── resolved
```
- `PullRequestClosed` (not merged) → back to `open` with `auto_fix_paused = true` for that
  incident (respect the human's decision; allow manual retry).
- A detection while `verifying` → `FixIneffective` → `open` (new attempt allowed).
- Virtual patch: `VirtualPatchActivated` on `IncidentOpened` if auto-shield;
  `VirtualPatchLifted` on `IncidentResolved`; re-activated on `IncidentReopened`.

## HTTP API

### SDK endpoints (auth: `Authorization: Bearer pb_live_…`; token → environment)
| Method | Path | Body / Response |
|--------|------|-----------------|
| POST | `/v1/sdk/heartbeat` | `HeartbeatRequest` → `200 SignedSdkConfig` or `304` (ETag = config version) |
| POST | `/v1/sdk/events` | gzip `EventBatch` (≤ 500 events, ≤ 1 MB) → `202 {accepted, rejected}` |

Rate limits per token: heartbeat 2/min/instance, events 60 req/min; excess → `429` with
`Retry-After` (SDK honors it). Token lookup cached 60s (hash → environment).

### Dashboard API (session cookie via Better Auth; all routes org-scoped)
| Method | Path | Purpose |
|--------|------|---------|
| GET/POST | `/api/apps` | list / create app |
| GET/PATCH | `/api/apps/:appId` | details / settings |
| POST | `/api/apps/:appId/environments/:envId/tokens` | create SDK token (shown once) |
| DELETE | `/api/tokens/:tokenId` | revoke |
| GET | `/api/apps/:appId/incidents?status=&env=` | list |
| GET | `/api/incidents/:id` | detail + timeline (from `domain_events`) + detections sample |
| POST | `/api/incidents/:id/ignore` | mark false positive (reason required) |
| POST | `/api/incidents/:id/fix` | manual (re)trigger fix |
| POST | `/api/incidents/:id/virtual-patch` | activate / lift manually |
| GET | `/api/apps/:appId/instances` | instances + status |
| GET | `/api/apps/:appId/routes` | route map |
| GET | `/api/apps/:appId/reports/:yyyy-mm` | monthly report JSON (+ `?format=pdf`) |
| POST | `/api/github/install-callback` | link installation to org/app |
| POST | `/api/apps/:appId/onboarding-pr` | "install it for me" PR |

### Webhooks
- `/webhooks/github` — verify `X-Hub-Signature-256`. Handle `installation`,
  `installation_repositories`, `pull_request` (`closed` merged / not merged), `push` to
  default branch (to know merge commits reached the branch).
- `/webhooks/stripe` (only with the optional billing module) — verify signature. Handle subscription created/updated/deleted,
  invoice paid/failed → `orgs.plan`.

All webhook handlers are idempotent (store delivery ID in `webhook_deliveries`).

## Config generation (`SdkConfig`)
Per environment, derived from `apps.settings` + active `virtual_patches`:
`{ version, modes: {sql_injection, shell_injection, path_traversal, ssrf}, virtualPatches:
[fingerprint...], ssrfAllowlist: [...], sampleRate, probe: {enabled, nonceKeys} }`.
`version` = monotonic counter bumped on any change. Signed with Ed25519
(`signature = sign(canonicalJSON(config))`, key id in `kid`). See `docs/10`.

## Worker jobs (pg-boss queues)
| Queue | Trigger | Does |
|-------|---------|------|
| `detections.group` | after ingest batch | fingerprint → open incident or record detection; activate virtual patch; bump config |
| `notify` | incident events | email / Slack (debounced: max 1 message per incident per hour) |
| `fix.start` | `IncidentOpened`, manual | eligibility → fix pipeline (`docs/07`) |
| `fix.verify-deploy` | heartbeat with new git SHA | GitHub compare API: is merge commit an ancestor of deployed SHA → `FixDeployed` |
| `incident.quiet-check` | cron every 15 min | `verifying` incidents past quiet period with no detections → `IncidentResolved` |
| `onboarding.pr` | user action | open SDK-install PR |
| `reports.monthly` | cron day 1 | generate reports |
| `retention` | cron daily | drop old detection partitions, delete expired agent sessions/files |
| `selfattack.run` | schedule (M6) | `docs/08` |

## Plan enforcement (only with `BILLING_ENABLED=true`; self-hosted installs have no limits)
Checked in the worker and API (never in the SDK): fix PR quota (count `fix_attempts` with
PR opened this billing period), app count, retention, Slack, self-attack. Over quota →
incident gets `needs_human` with reason `quota_exceeded` and an upgrade CTA.

## Dashboard pages
- **Overview:** protection status per app/env (instances, mode, last heartbeat), attacks
  blocked (7/30 days chart), open incidents by severity.
- **Incidents list** with filters; **Incident detail**: plain-language summary, evidence,
  timeline, fix attempt status, PR link, actions (ignore, retry fix, virtual patch toggle).
- **Setup:** install instructions, tokens, GitHub connection, onboarding PR button.
- **Settings:** modes, auto-shield, auto-fix, quiet period, allowlists, notifications,
  billing (Stripe customer portal), members.
- **Report:** monthly report view + PDF download.

## Observability
- Metrics: ingest rate, rejected events, grouping latency, fix pipeline duration and
  success rate, cost per fix, PR merge rate, SDK internal error counters (from heartbeats).
- Alert (to operators): ingest 5xx > 1%, fix success rate < 50% over 24h, any SDK
  `internalErrors` spike across customers (possible SDK bug → consider kill-switch config).

## Global kill switch
`SdkConfig.modes` can be forced to `off` for all environments (admin-only endpoint,
audited event). Used if an SDK release misbehaves in the wild.
