# ADR-0022: Monthly report

- Status: accepted
- Date: 2026-12-08

## Context
docs/02 F5: a web and PDF report per app (attacks blocked by class, incidents
opened/resolved, mean time to fix, open risks, coverage), suitable as compliance evidence.
Detections are deleted after 7–90 days depending on the plan.

## Decision
- **Snapshots.** `reports.monthly` (cron, day 1, 06:00 UTC) freezes last month's report per
  app into `monthly_reports` (tenant table, RLS) for plans that include reports (Pro, Team).
  Finished months are served from the snapshot. The running month, or a month without a
  snapshot, is computed live and marked `preliminary` when the month is not over.
- **As-of-end semantics.** Incident status, open risks and virtual-patch state are replayed
  from `domain_events` up to the month's end, using the shared incident state machine.
  Attack counts come from detections received in the month. Coverage counts instances that
  sent a heartbeat during the month, with the latest instance's modes.
- **Mean time to fix** = mean hours from `IncidentOpened` to `IncidentResolved` for
  incidents resolved in the month. Resolution happens after deploy + quiet period, so this
  measures the whole loop, not just PR time.
- **PDF without a dependency.** `packages/reports` has a ~150-line PDF 1.4 writer (standard
  Helvetica, WinAnsi text, page breaks, uncompressed streams so tests can read the text).
  Tests check the xref offsets and stream lengths. Non-Latin-1 characters become "?", which
  is acceptable for the report's own strings and app names.
- Free plan: 402 `plan_limit` (docs/02: report on Pro and Team).

## Consequences
- A snapshot regenerated later (manual job run with `{month}`) can show fewer attacks if
  detections have expired. The first run on day 1 is the record.
