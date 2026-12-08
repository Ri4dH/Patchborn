/** An email to send (text + minimal HTML). */
export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** Email delivery (Resend in production; fakes in tests; log-only in local dev). */
export interface EmailSender {
  send(message: EmailMessage): Promise<void>;
}

/**
 * Resend over its HTTP API (`POST https://api.resend.com/emails`). No SDK dependency; the
 * key lives only in the worker's environment.
 */
export class ResendEmailSender implements EmailSender {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async send(m: EmailMessage): Promise<void> {
    const res = await this.fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${this.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        from: this.from,
        to: [m.to],
        subject: m.subject,
        text: m.text,
        html: m.html,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`resend: HTTP ${res.status}`);
  }
}

/** Local development without a Resend key: logs instead of sending. */
export class LogEmailSender implements EmailSender {
  readonly sent: EmailMessage[] = [];
  async send(m: EmailMessage): Promise<void> {
    this.sent.push(m);
    console.log(
      JSON.stringify({
        level: "info",
        msg: "email (not sent: no RESEND_API_KEY)",
        to: m.to,
        subject: m.subject,
      }),
    );
  }
}
