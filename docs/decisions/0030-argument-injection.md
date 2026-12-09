# ADR-0030: Argument-injection heuristics (monitor-only)

- Status: accepted
- Date: 2026-12-09

## Context
M6.5 / docs/04: `execFile`/`spawn` without a shell get `{kind:"argv", file, args}` and
monitor-only argument-injection heuristics. The fix for shell injection is to move to
execFile with an argv array, so this is also the follow-up risk on fixed code.

## Decision
- Reported under the existing `shell_injection` detector with the existing
  `ARG_INJECTION` reason, so incidents, copy and the playbook ("add `--` before user
  positional arguments") already fit.
- Flag when a request value starting with `-` (not a negative number) is, or starts, an
  argument before the first `--`, or when a request value is the program itself.
  Severity `high` for options known to run commands, write files or redirect connections;
  `medium` otherwise. Confidence `medium`.
- **Monitor-only by reason:** `MONITOR_ONLY_REASONS = ["ARG_INJECTION"]`. The SDK never
  blocks these, whatever the mode or virtual patches, because many tools accept user-chosen
  flags legitimately (`ls -la` in an admin console).
- Corpus: 33 attacks across git, tar, ssh/scp, curl/wget, find, rsync, zip, sendmail,
  convert, ffmpeg, grep, sort, less, node, python and program choice; 108 benign
  vectors; a running-SDK test shows the call proceeds in block mode.

## Consequences
- Monitor-mode noise is possible for apps that pass user flags on purpose. Users can
  turn off the shell detector only for such fingerprints by ignoring the incident.
