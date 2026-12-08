import { describe, expect, it, vi } from "vitest";
import { ResendEmailSender } from "../src/notify/email.js";
import { renderIncidentEmail } from "../src/notify/templates.js";

describe("ResendEmailSender", () => {
  it("posts to the Resend API with the key and message", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    await new ResendEmailSender(
      "re_key",
      "alerts@example.test",
      fetchImpl as unknown as typeof fetch,
    ).send({ to: "a@b.test", subject: "s", text: "t", html: "<p>t</p>" });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer re_key");
    expect(JSON.parse(init.body as string)).toMatchObject({
      from: "alerts@example.test",
      to: ["a@b.test"],
      subject: "s",
    });
  });

  it("throws on API errors (the job is retried)", async () => {
    const fetchImpl = vi.fn(async () => new Response("no", { status: 500 }));
    await expect(
      new ResendEmailSender("k", "f", fetchImpl as unknown as typeof fetch).send({
        to: "a",
        subject: "s",
        text: "t",
        html: "h",
      }),
    ).rejects.toThrow(/500/);
  });
});

describe("email templates", () => {
  it("escape HTML from incident fields", () => {
    const inc = {
      id: "inc_1",
      detector: "ssrf",
      route: "GET /<script>",
      blockedCount: 0,
      appFrame: null,
      needsHumanReason: null,
    } as never;
    const m = renderIncidentEmail("incident_opened", inc, "app", "https://x.test", "a@b.test");
    expect(m.html).not.toContain("<script>");
    expect(m.subject).toMatch(/^Detected: SSRF attempt/);
  });
});
