import { z } from "zod";

/** Slack mrkdwn escaping. */
export const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Action ids of the incident message buttons. */
export const ACTIONS = { ignore: "patchborn_ignore", retryFix: "patchborn_retry_fix" } as const; // brand-check: allow (stable Slack action ids)

/**
 * Incident message with buttons (M6.6). Same words as the email (no payloads, docs/09 T4);
 * "Retry fix" only where a fix can be started.
 */
export function incidentBlocks(m: {
  subject: string;
  body: string;
  link: string;
  incidentId: string;
  canRetryFix: boolean;
}): unknown[] {
  return [
    { type: "section", text: { type: "mrkdwn", text: `*${esc(m.subject)}*\n${esc(m.body)}` } },
    {
      type: "actions",
      elements: [
        { type: "button", text: { type: "plain_text", text: "Open incident" }, url: m.link },
        ...(m.canRetryFix
          ? [
              {
                type: "button",
                action_id: ACTIONS.retryFix,
                value: m.incidentId,
                text: { type: "plain_text", text: "Retry fix" },
              },
            ]
          : []),
        {
          type: "button",
          action_id: ACTIONS.ignore,
          value: m.incidentId,
          style: "danger",
          text: { type: "plain_text", text: "Not an attack" },
          confirm: {
            title: { type: "plain_text", text: "Not an attack?" },
            text: { type: "plain_text", text: "This ignores the incident and lifts its block." },
            confirm: { type: "plain_text", text: "Ignore" },
            deny: { type: "plain_text", text: "Cancel" },
          },
        },
      ],
    },
  ];
}

/** The parts of a `block_actions` interaction payload the platform uses. */
export const BlockActions = z.object({
  type: z.literal("block_actions"),
  team: z.object({ id: z.string().max(64) }),
  user: z.object({ id: z.string().max(64) }),
  response_url: z.string().max(500),
  actions: z
    .array(z.object({ action_id: z.string().max(100), value: z.string().max(64).optional() }))
    .min(1)
    .max(5),
});
export type BlockActions = z.infer<typeof BlockActions>;
