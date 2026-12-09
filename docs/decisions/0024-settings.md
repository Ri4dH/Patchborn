# ADR-0024: Settings — consent, concurrency, Slack

- Status: accepted
- Date: 2026-12-08

## Context
M5.5 / docs/02 F6: modes, auto-shield, auto-fix opt-in consent, allowlists and Slack. All
settings must change SDK behavior within 60 s. docs/07 requires explicit consent before any
code is processed by the fix agent.

## Decision
- **Consent is recorded, not inferred.** `settings.autoFixConsent = { userId, at }` is set
  only by the API, when an admin turns auto-fix on with `autoFixConsent: true`, after
  reading the consent text. It cannot be patched directly. Without it the API refuses
  manual fixes (409) and the worker skips every attempt, manual or automatic, because a
  manual fix also sends code to Anthropic. Turning auto-fix off keeps the record.
- **maxConcurrentFixes** counts running attempts per app. A start beyond the limit is
  re-queued after 5 minutes (same singleton key) instead of being dropped.
- **Slack** posts the same words as the email (no payloads) to an incoming webhook on the
  Team plan. The URL must be `https://hooks.slack.com/services/…`, enforced by the shared
  schema and again by the sender, with redirects off and a 10 s timeout: a tenant-supplied
  URL must not make our worker call other hosts. Slack and email are debounced separately,
  and a failing webhook never blocks email.
- **Block suggestion:** after 7 days with any detector still in watch-only mode, the
  overview shows a banner linking to Settings.
- **60 s:** settings changes bump every environment's config version, and SDK heartbeats
  (54–60 s, ADR-0011) fetch the signed config. An e2e checks modes, allowlist add/remove and
  detector-off on a running app.

## Consequences
- Existing apps with auto-fix on and no recorded consent stop getting fixes until an admin
  accepts. That is the safe direction, and nothing is in production yet.
