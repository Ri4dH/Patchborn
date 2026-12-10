# ADR-0031: Slack app (interactive)

- Status: accepted
- Date: 2026-12-09

## Context
M6.6: a Slack app where people can ignore an incident or retry a fix from Slack. Until now
Slack (Team plan) was a one-way incoming webhook (ADR-0024).

## Decision
- **Install:** OAuth v2 with scopes `chat:write` and `incoming-webhook` (the installer picks
  the channel). One installation per org, Team plan only. The bot token is stored
  encrypted with AES-256-GCM (`SLACK_TOKEN_KEY`) and decrypted only in the worker to post
  and never logged.
- **Who acts:** a Slack user must first link their Slack account to a Patchborn user. An
  unlinked click gets an ephemeral message with a signed, 30-minute link to the
  dashboard; the signed-in user confirms, and the link is refused for another org.
  Actions then run with that user's identity and current membership, through the same
  code as the dashboard (`incident-actions.ts`): ignoring is attributed to the user in
  the timeline, and "Retry fix" still needs the recorded auto-fix consent and a startable
  incident.
- **Interactivity endpoint** `/webhooks/slack/interactions`: Slack signing secret (v0
  HMAC, 5-minute window) over the raw body. It answers 200 at once and runs the action in
  the background, replying through `response_url`, which must be a `hooks.slack.com`
  URL. Unknown workspaces and other interaction types are ignored.
- **Messages:** the worker posts the same words as the email (no payloads) with "Open
  incident", "Retry fix" (only when a fix can start) and "Not an attack" (with a confirm
  dialog). The app is preferred over the webhook when both are set up; each channel keeps
  its own debounce.
- Slack Web API over `fetch` to `slack.com` (no SDK dependency).

## Consequences
- The maintainer creates the Slack app (manifest values in the self-hosting guide (docs/self-hosting.md)) and sets
  six variables. Without them the webhook path keeps working.
