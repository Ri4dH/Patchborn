import { SlackWebhookUrl } from "@patchborn/shared/schemas";
import type { EmailMessage } from "./email.js";

/** Posts a message to a Slack incoming webhook (docs/02 F2: Slack on Team). */
export interface SlackSender {
  send(webhookUrl: string, text: string): Promise<void>;
}

/**
 * Real sender. Re-validates the URL (only hooks.slack.com), never follows redirects and
 * times out, so a tenant setting cannot make the worker call other hosts.
 */
export class HttpSlackSender implements SlackSender {
  async send(webhookUrl: string, text: string): Promise<void> {
    const url = SlackWebhookUrl.parse(webhookUrl);
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Slack webhook answered HTTP ${res.status}`);
  }
}

/** Records messages (tests, local runs without Slack). */
export class LogSlackSender implements SlackSender {
  readonly sent: { webhookUrl: string; text: string }[] = [];
  async send(webhookUrl: string, text: string): Promise<void> {
    this.sent.push({ webhookUrl, text });
  }
}

/** Slack mrkdwn escaping (&, <, >). */
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Same words as the email, in Slack's format; no payloads (docs/09 T4). */
export function slackTextFromEmail(m: EmailMessage, link: string): string {
  const body = m.text.split("\n\nDetails:")[0] ?? m.text;
  return `*${esc(m.subject)}*\n${esc(body)}\n<${link}|Open the incident>`;
}
