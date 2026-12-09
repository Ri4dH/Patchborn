import { z } from "zod";

export interface SlackInstallation {
  teamId: string;
  teamName: string;
  botToken: string;
  channelId: string;
  channelName: string;
}

/** Slack Web API calls the platform makes; HTTP in production, a fake in tests. */
export interface SlackApi {
  /** OAuth v2: exchange the install code (scopes chat:write, incoming-webhook). */
  oauthAccess(code: string, redirectUri: string): Promise<SlackInstallation>;
  postMessage(
    botToken: string,
    channel: string,
    text: string,
    blocks: unknown[],
  ): Promise<{ ts: string }>;
  /** Reply through an interaction's response_url (ephemeral or replace). */
  respond(
    responseUrl: string,
    body: { text: string; response_type?: "ephemeral" | "in_channel"; replace_original?: boolean },
  ): Promise<void>;
}

/** Response URLs must be Slack's own hooks host (they come from a signed payload, but still). */
export const RESPONSE_URL = /^https:\/\/hooks\.slack\.com\/(actions|commands)\/[A-Za-z0-9/_-]+$/;

const OAuth = z.object({
  ok: z.literal(true),
  access_token: z.string().min(1),
  team: z.object({ id: z.string(), name: z.string() }),
  incoming_webhook: z.object({ channel_id: z.string(), channel: z.string() }),
});

export class HttpSlackApi implements SlackApi {
  constructor(
    private readonly clientId: string,
    private readonly clientSecret: string,
  ) {}

  private async call(
    method: string,
    body: URLSearchParams | string,
    headers: Record<string, string>,
  ): Promise<unknown> {
    const res = await fetch(`https://slack.com/api/${method}`, {
      method: "POST",
      body,
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    const json = (await res.json()) as { ok?: boolean; error?: string };
    if (!json.ok) throw new Error(`slack ${method}: ${json.error ?? res.status}`);
    return json;
  }

  async oauthAccess(code: string, redirectUri: string): Promise<SlackInstallation> {
    const auth = Buffer.from(`${this.clientId}:${this.clientSecret}`).toString("base64");
    const r = OAuth.parse(
      await this.call("oauth.v2.access", new URLSearchParams({ code, redirect_uri: redirectUri }), {
        authorization: `Basic ${auth}`,
      }),
    );
    return {
      teamId: r.team.id,
      teamName: r.team.name,
      botToken: r.access_token,
      channelId: r.incoming_webhook.channel_id,
      channelName: r.incoming_webhook.channel,
    };
  }

  async postMessage(
    botToken: string,
    channel: string,
    text: string,
    blocks: unknown[],
  ): Promise<{ ts: string }> {
    const r = (await this.call(
      "chat.postMessage",
      JSON.stringify({ channel, text, blocks, unfurl_links: false }),
      {
        authorization: `Bearer ${botToken}`,
        "content-type": "application/json; charset=utf-8",
      },
    )) as { ts?: string };
    return { ts: r.ts ?? "" };
  }

  async respond(responseUrl: string, body: Parameters<SlackApi["respond"]>[1]): Promise<void> {
    if (!RESPONSE_URL.test(responseUrl)) throw new Error("response_url is not a Slack hooks URL");
    await fetch(responseUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
  }
}

/** Records calls (tests). */
export class FakeSlackApi implements SlackApi {
  readonly posted: { botToken: string; channel: string; text: string; blocks: unknown[] }[] = [];
  readonly responses: { url: string; body: Parameters<SlackApi["respond"]>[1] }[] = [];
  install: SlackInstallation = {
    teamId: "T123",
    teamName: "Acme",
    botToken: "xoxb-fake-token",
    channelId: "C123",
    channelName: "#security",
  };

  async oauthAccess(): Promise<SlackInstallation> {
    return this.install;
  }
  async postMessage(botToken: string, channel: string, text: string, blocks: unknown[]) {
    this.posted.push({ botToken, channel, text, blocks });
    return { ts: `${this.posted.length}.000` };
  }
  async respond(url: string, body: Parameters<SlackApi["respond"]>[1]) {
    this.responses.push({ url, body });
  }
}
