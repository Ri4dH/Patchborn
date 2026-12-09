import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  ACTIONS,
  BlockActions,
  decryptSecret,
  encryptSecret,
  HttpSlackApi,
  incidentBlocks,
  RESPONSE_URL,
  signSlackRequest,
  verifySlackSignature,
} from "../src/index.js";

const SECRET = "slack-signing-secret";
const now = 1_800_000_000;

describe("Slack request signatures (docs/09 T11)", () => {
  const raw = "payload=%7B%7D";
  it("accepts a valid signature", () => {
    expect(
      verifySlackSignature(raw, String(now), signSlackRequest(raw, SECRET, now), SECRET, now),
    ).toBe(true);
  });
  it.each([
    ["wrong secret", signSlackRequest(raw, "other", now), String(now)],
    ["tampered body", signSlackRequest("payload=x", SECRET, now), String(now)],
    ["replay after 5 minutes", signSlackRequest(raw, SECRET, now - 301), String(now - 301)],
    ["missing", undefined, String(now)],
    ["bad timestamp", signSlackRequest(raw, SECRET, now), "abc"],
  ])("rejects %s", (_n, sig, ts) => {
    expect(verifySlackSignature(raw, ts, sig, SECRET, now)).toBe(false);
  });
});

describe("bot token encryption", () => {
  const key = randomBytes(32).toString("base64");
  it("round-trips and does not leak the token", () => {
    const sealed = encryptSecret("xoxb-1-secret", key);
    expect(sealed).not.toContain("xoxb");
    expect(decryptSecret(sealed, key)).toBe("xoxb-1-secret");
    expect(encryptSecret("xoxb-1-secret", key)).not.toBe(sealed); // random IV
  });
  it("detects tampering and wrong keys", () => {
    const sealed = encryptSecret("xoxb-1-secret", key);
    const parts = sealed.split(".");
    parts[3] = Buffer.from("xoxb-2-secret").toString("base64");
    expect(() => decryptSecret(parts.join("."), key)).toThrow();
    expect(() => decryptSecret(sealed, randomBytes(32).toString("base64"))).toThrow();
    expect(() => encryptSecret("x", "short")).toThrow(/32 bytes/);
  });
});

describe("messages and payloads", () => {
  it("incident blocks: no payloads, retry only when possible, confirm on ignore", () => {
    const b = JSON.stringify(
      incidentBlocks({
        subject: "Blocked: SQL <x>",
        body: "Someone tried…",
        link: "https://app.example.test/incidents/inc_1",
        incidentId: "inc_1",
        canRetryFix: false,
      }),
    );
    expect(b).toContain("Blocked: SQL &lt;x&gt;");
    expect(b).toContain(ACTIONS.ignore);
    expect(b).not.toContain(ACTIONS.retryFix);
    expect(b).toContain('"confirm"');
    expect(
      JSON.stringify(
        incidentBlocks({ subject: "s", body: "b", link: "l", incidentId: "i", canRetryFix: true }),
      ),
    ).toContain(ACTIONS.retryFix);
  });
  it("parses block_actions and only trusts Slack response URLs", async () => {
    expect(
      BlockActions.parse({
        type: "block_actions",
        team: { id: "T1" },
        user: { id: "U1" },
        response_url: "https://hooks.slack.com/actions/T1/1/abc",
        actions: [{ action_id: ACTIONS.ignore, value: "inc_1" }],
      }).actions[0]?.value,
    ).toBe("inc_1");
    expect(RESPONSE_URL.test("https://hooks.slack.com/actions/T1/1/abc")).toBe(true);
    expect(RESPONSE_URL.test("https://169.254.169.254/latest")).toBe(false);
    await expect(
      new HttpSlackApi("id", "secret").respond("http://127.0.0.1:1/x", { text: "x" }),
    ).rejects.toThrow(/not a Slack hooks URL/);
  });
});
