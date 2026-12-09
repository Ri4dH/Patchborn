import { createHmac, generateKeyPairSync } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  FakeGitHubApp,
  OctokitGitHubApp,
  splitRepo,
  verifyWebhookSignature,
  WebhookPayloads,
} from "../src/index.js";

describe("webhook signatures (M4.1)", () => {
  const secret = "whsec-test";
  const body = JSON.stringify({ action: "closed" });
  const sig = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

  it("accepts the right signature", () => {
    expect(verifyWebhookSignature(secret, body, sig)).toBe(true);
    expect(verifyWebhookSignature(secret, Buffer.from(body), sig)).toBe(true);
  });

  it.each([
    ["missing header", undefined],
    ["wrong scheme", sig.replace("sha256=", "sha1=")],
    ["truncated", sig.slice(0, -2)],
    ["other secret", `sha256=${createHmac("sha256", "nope").update(body).digest("hex")}`],
  ])("rejects %s", (_n, header) => {
    expect(verifyWebhookSignature(secret, body, header)).toBe(false);
  });

  it("rejects a tampered body", () => {
    expect(verifyWebhookSignature(secret, body.replace("closed", "opened"), sig)).toBe(false);
  });

  it("parses the payload fields Patchborn uses", () => {
    const pr = WebhookPayloads.pull_request.parse({
      action: "closed",
      pull_request: {
        number: 7,
        merged: true,
        merge_commit_sha: "abc1234",
        head: { ref: "patchborn/fix-1" },
        base: { ref: "main" },
        extra: 1,
      },
      repository: { full_name: "acme/shop" },
    });
    expect(pr.pull_request.merged).toBe(true);
    expect(() => WebhookPayloads.push.parse({ ref: "refs/heads/main" })).toThrow();
  });
});

describe("GitHubApp surface", () => {
  it("has no merge capability anywhere (invariant 5)", () => {
    for (const proto of [FakeGitHubApp.prototype, OctokitGitHubApp.prototype]) {
      expect(Object.getOwnPropertyNames(proto).filter((n) => /merge/i.test(n))).toEqual([]);
    }
  });

  it("splits repository names strictly", () => {
    expect(splitRepo("acme/shop.web")).toEqual({ owner: "acme", repo: "shop.web" });
    expect(() => splitRepo("acme/../x")).toThrow();
    expect(() => splitRepo("https://github.com/acme/shop")).toThrow();
  });
});

/** HTTP-level test of the Octokit implementation against a local GitHub stand-in. */
describe("OctokitGitHubApp (HTTP layer)", () => {
  let server: Server;
  let base = "";
  const calls: { method: string; url: string; body: unknown; auth: string }[] = [];
  const privateKey = generateKeyPairSync("rsa", { modulusLength: 2048 })
    .privateKey.export({ type: "pkcs1", format: "pem" })
    .toString();

  async function readBody(req: IncomingMessage): Promise<unknown> {
    let s = "";
    for await (const c of req) s += c;
    return s ? JSON.parse(s) : null;
  }

  beforeAll(async () => {
    server = createServer(async (req, res) => {
      const body = await readBody(req);
      calls.push({
        method: req.method ?? "",
        url: req.url ?? "",
        body,
        auth: String(req.headers.authorization),
      });
      const send = (status: number, data: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(data));
      };
      const u = req.url ?? "";
      if (u.startsWith("/app/installations/42/access_tokens"))
        return send(201, {
          token: "ghs_minted",
          expires_at: "2026-12-08T13:00:00Z",
          permissions: { contents: "read" },
          repository_selection: "selected",
        });
      if (u.startsWith("/repos/acme/shop/contents/package.json"))
        return send(200, {
          type: "file",
          encoding: "base64",
          content: Buffer.from('{"name":"shop"}').toString("base64"),
        });
      if (u.startsWith("/repos/acme/shop/contents/")) return send(404, { message: "Not Found" });
      if (u === "/repos/acme/shop/git/commits/base0000")
        return send(200, { sha: "base0000", tree: { sha: "tree0000" } });
      if (u === "/repos/acme/shop/git/blobs") return send(201, { sha: "blob1111" });
      if (u === "/repos/acme/shop/git/trees") return send(201, { sha: "tree2222" });
      if (u === "/repos/acme/shop/git/commits") return send(201, { sha: "commit3333" });
      if (u === "/repos/acme/shop/git/refs") return send(201, { ref: "refs/heads/x" });
      if (u === "/repos/acme/shop/pulls")
        return send(201, { number: 12, html_url: "https://github.com/acme/shop/pull/12" });
      if (u === "/repos/acme/shop/issues/12/labels") return send(200, []);
      return send(404, { message: `unexpected ${req.method} ${u}` });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.close();
  });

  it("mints a read-only token scoped to one repository, authenticated with an app JWT", async () => {
    calls.length = 0;
    const mints: unknown[] = [];
    const t = await new OctokitGitHubApp(
      { appId: "1", privateKey },
      { baseUrl: base, onTokenMint: (m) => mints.push(m) },
    ).mintToken(42, {
      repositories: ["shop"],
      permissions: { contents: "read" },
    });
    expect(t).toEqual({ token: "ghs_minted", expiresAt: "2026-12-08T13:00:00Z" });
    const call = calls.find((c) => c.url.startsWith("/app/installations/42/access_tokens"));
    expect(call?.body).toEqual({ repositories: ["shop"], permissions: { contents: "read" } });
    expect(call?.auth).toMatch(/^bearer ey/i);
    // docs/09 T8: every mint is reported for the audit log
    expect(mints).toEqual([
      {
        installationId: 42,
        purpose: "agent-read",
        repositories: ["shop"],
        permissions: { contents: "read" },
        expiresAt: "2026-12-08T13:00:00Z",
      },
    ]);
  });

  it("reads files and returns null for missing ones", async () => {
    const mints: { purpose: string }[] = [];
    const gh = new OctokitGitHubApp(
      { appId: "1", privateKey },
      { baseUrl: base, onTokenMint: (m) => mints.push(m) },
    );
    expect(await gh.getFile(42, "acme/shop", "package.json", "main")).toBe('{"name":"shop"}');
    // the installation client's own token mint is reported too (once, then cached)
    expect(mints).toEqual([
      expect.objectContaining({
        installationId: 42,
        purpose: "app",
        permissions: { contents: "read" },
      }),
    ]);
    expect(await gh.getFile(42, "acme/shop", "nope.json", "main")).toBeNull();
  });

  it("creates blob → tree → commit → ref, then a non-draft PR with labels", async () => {
    const gh = new OctokitGitHubApp(
      { appId: "1", privateKey },
      {
        baseUrl: base,
        onTokenMint: () => {
          throw new Error("audit sink down");
        },
      },
    );
    calls.length = 0;
    const { commitSha } = await gh.createBranchCommit(42, "acme/shop", {
      baseSha: "base0000",
      branch: "patchborn/fix-1",
      message: "fix",
      files: [{ path: "src/a.ts", content: "x" }],
      author: { name: "Bot", email: "bot@example.test" },
    });
    expect(commitSha).toBe("commit3333");
    const pr = await gh.openPullRequest(42, "acme/shop", {
      head: "patchborn/fix-1",
      base: "main",
      title: "t",
      body: "b",
      labels: ["security"],
    });
    expect(pr).toEqual({ number: 12, url: "https://github.com/acme/shop/pull/12" });
    const paths = calls.map((c) => `${c.method} ${c.url}`);
    expect(paths).toEqual(
      expect.arrayContaining([
        "POST /repos/acme/shop/git/blobs",
        "POST /repos/acme/shop/git/trees",
        "POST /repos/acme/shop/git/commits",
        "POST /repos/acme/shop/git/refs",
        "POST /repos/acme/shop/pulls",
        "POST /repos/acme/shop/issues/12/labels",
      ]),
    );
    const pull = calls.find((c) => c.url === "/repos/acme/shop/pulls")?.body as Record<
      string,
      unknown
    >;
    expect(pull.draft).toBe(false);
    expect(JSON.stringify(calls)).not.toMatch(/merge|auto_merge/i);
    expect(calls.find((c) => c.url === "/repos/acme/shop/git/refs")?.body).toEqual({
      ref: "refs/heads/patchborn/fix-1",
      sha: "commit3333",
    });
  });
});
