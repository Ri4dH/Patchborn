# ADR-0029: Prompt-injection monitoring (monitor-only)

- Status: accepted
- Date: 2026-12-09

## Context
M6.4 / docs/05: hook `@anthropic-ai/sdk` and `openai` create calls; when user input flows
into a request that also defines tools, flag known injection patterns; monitor-only;
sampled, redacted cases go to an offline cloud classifier.

## Decision
- **Detector `prompt_injection`, monitor-only by construction.** `MONITOR_ONLY_DETECTORS`
  in shared: the SDK reports it as `detected` even when configured to block, settings
  refuse `block` (schema refinement), and the settings page offers only off/monitor. No
  prompt is ever blocked: the patterns are heuristics, and the harm happens in the tools,
  which the fix playbook hardens.
- **Fires only when** a request value (≥ 12 chars) matches one of ten specific patterns
  (instruction overrides, persona switches, prompt extraction, fake role tags, mode
  jailbreaks, tool coaxing, exfiltration to URLs/emails) *and* appears verbatim in the
  prompt of a call that defines tools/functions. Calls without tools are not inspected.
  Corpus: 33 attacks, 120 benign texts; properties: never without tools, never when the
  text does not reach the prompt.
- **Hooks:** `Anthropic.Messages`, `Anthropic.Beta.Messages`, `OpenAI.Chat.Completions`,
  `OpenAI.Responses` `create` (static class paths in the main entry, plus the internal
  resource files for ESM). Verified against the real `@anthropic-ai/sdk` 1.18 and `openai`
  7.71 clients with a local mock API.
- **Offline cloud classifier:** not built. Events already carry a redacted snippet (≤ 256
  chars) and the operation window; a classifier over sampled events can come later,
  without SDK changes.

## Consequences
- Prompt injection appears as incidents and in reports like the other detectors. The fix
  agent's playbook focuses on tool authorization and confirmation, not on prompt wording.
