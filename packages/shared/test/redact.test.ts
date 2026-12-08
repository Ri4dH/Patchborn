import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { BRAND } from "../src/brand.js";
import {
  INPUT_SNIPPET_MAX,
  OPERATION_SNIPPET_MAX,
  redact,
  redactInputSnippet,
  redactOperationSnippet,
} from "../src/redact.js";

/**
 * Fake credentials are assembled at runtime so no credential-shaped literal exists in the
 * repository (keeps secret scanners and push protection quiet).
 */
const fake = (...parts: string[]): string => parts.join("");
const ALNUM24 = "a1B2c3D4e5F6g7H8i9J0k1L2";

describe("redact: masking rules (docs/09)", () => {
  it("masks emails as e***@d***.tld", () => {
    expect(redact("contact bob.smith@example.com now")).toBe("contact b***@e***.com now");
    expect(redact("x@mail.example.co.uk")).toBe("x***@m***.uk");
  });

  it("masks JWTs", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc123_-XYZ";
    expect(redact(`Bearer ${jwt}`)).toBe("Bearer [jwt]");
  });

  it("masks long hex runs (>= 32 chars) but not shorter ones", () => {
    expect(redact("sha 0123456789abcdef0123456789abcdef01234567 end")).toBe("sha [secret] end");
    const hex31 = "0123456789abcdef0123456789abcde";
    expect(redact(hex31)).toBe(hex31);
  });

  it("masks long base64-like runs that mix upper, lower and digits", () => {
    expect(redact("key AKIAIOSFODNN7EXAMPLEwJalrXUtnFEMI/K7MDENG")).toBe("key [secret]");
    expect(redact("dGhpcyBpcyBhIHNlY3JldCB2YWx1ZSAxMjM0NTY3OA==")).toBe("[secret]");
  });

  it("does not mask long paths or identifiers without secret-like entropy", () => {
    const path = "/usr/local/lib/node_modules/some_package_name/index";
    expect(redact(path)).toBe(path);
    const traversal = "../../../../../../../../../../etc/passwd";
    expect(redact(traversal)).toBe(traversal);
  });

  it("masks Luhn-valid card-like digit runs", () => {
    expect(redact("card 4111 1111 1111 1111 ok")).toBe("card [card] ok");
    expect(redact("4111-1111-1111-1111")).toBe("[card]");
    expect(redact("4111111111111111")).toBe("[card]");
  });

  it("keeps Luhn-invalid digit runs and short numbers", () => {
    expect(redact("4111111111111112")).toBe("4111111111111112");
    expect(redact("id = 12345")).toBe("id = 12345");
  });

  it("masks password/token/api_key values in key=value, key: value and JSON forms", () => {
    expect(redact("password=hunter2&x=1")).toBe("password=[redacted]&x=1");
    expect(redact("api_key=abc123")).toBe("api_key=[redacted]");
    expect(redact("TOKEN: xyz")).toBe("TOKEN: [redacted]");
    expect(redact("access_token=abc&b=2")).toBe("access_token=[redacted]&b=2");
    expect(redact('{"password":"hunter2","a":1}')).toBe('{"password":"[redacted]","a":1}');
    expect(redact("WHERE password = 'x' OR 1=1")).toBe("WHERE password = '[redacted]' OR 1=1");
  });

  it.each([
    "' OR 1=1 --",
    "name ASC; DROP TABLE users--",
    "$(whoami)",
    "img.png; rm -rf /",
    "../../etc/passwd",
    "http://169.254.169.254/latest/meta-data",
    "http://2130706433/",
    "select the best option",
    "SELECT * FROM users WHERE name = '' OR 1=1 --'",
  ])("keeps attack evidence and prose intact: %s", (s) => {
    expect(redact(s)).toBe(s);
  });
});

describe("redact: named credential formats (ADR-0003)", () => {
  const cases: [string, string][] = [
    ["AWS access key id", fake("AK", "IA", "IOSFODNN7EXAMPLE")],
    ["AWS temporary key id", fake("AS", "IA", "Y34FZKBOKMUTVV7A")],
    ["GitHub classic token", fake("gh", "p_", ALNUM24, "abcdefghijkl")],
    ["GitHub app token", fake("gh", "s_", ALNUM24, "abcdefghijkl")],
    ["GitHub fine-grained token", fake("github", "_pat_", "11ABCDEFG0", "_", ALNUM24, ALNUM24)],
    ["Stripe live secret key", fake("sk", "_live_", ALNUM24)],
    ["Stripe test secret key", fake("sk", "_test_", ALNUM24)],
    ["Stripe restricted key", fake("rk", "_live_", ALNUM24)],
    ["Slack bot token", fake("xo", "xb-", "1234567890-1234567890-", "abcdefghijklmnopqrstuvwx")],
    ["Slack user token", fake("xo", "xp-", "1234567890-abcdefghij")],
    ["Patchborn live token", fake(BRAND.tokenPrefixLive, ALNUM24)],
    ["Patchborn test token", fake(BRAND.tokenPrefixTest, "abcdefghijklmnop")],
  ];

  it.each(cases)("masks a %s", (_name, token) => {
    expect(redact(`x ${token} y`)).toBe("x [secret] y");
    expect(redact(`?q=${token}&z=1`)).toBe("?q=[secret]&z=1");
  });

  it.each(cases)("does not leave a tail of a %s that is followed by token characters", (_n, t) => {
    expect(redact(`${t}EXTRA/tail==`)).toBe("[secret]");
  });

  it("masks short named tokens that the entropy heuristic alone would miss", () => {
    const short = fake(BRAND.tokenPrefixLive, "abcdefgh");
    expect(short.length).toBeLessThan(32);
    expect(redact(short)).toBe("[secret]");
    expect(redact(fake("sk", "_live_", "abcdefgh"))).toBe("[secret]");
  });

  it("masks JWTs in headers and query strings", () => {
    const jwt = fake("eyJ", "hbGciOiJIUzI1NiJ9", ".", "eyJzdWIiOiIxIn0", ".", "sig_-Z9");
    expect(redact(`authorization: Bearer ${jwt}`)).toBe("authorization: Bearer [jwt]");
    expect(redact(`?t=${jwt}`)).toBe("?t=[jwt]");
  });

  it("masks PEM private-key blocks, including RSA/EC/OpenSSH variants", () => {
    for (const kind of ["", "RSA ", "EC ", "OPENSSH ", "ENCRYPTED "]) {
      const pem = fake(
        "-----BEGIN ",
        kind,
        "PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\nabc+/def==\n-----END ",
        kind,
        "PRIVATE KEY-----",
      );
      expect(redact(`key: ${pem} done`)).toBe("key: [private-key] done");
    }
  });

  it("masks an unterminated PEM block (snippet cut mid-key) to the end", () => {
    const pem = fake("-----BEGIN ", "PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEF");
    expect(redact(`x ${pem}`)).toBe("x [private-key]");
  });

  it("masks hex runs of 32+ chars in either case", () => {
    expect(redact("a".repeat(0) + "DEADBEEF".repeat(4))).toBe("[secret]");
    expect(redact("deadbeef".repeat(5))).toBe("[secret]");
  });

  it("masks long lower-case base64/base64url runs that contain digits", () => {
    expect(redact("tok q7k2m9x4w8p3n6r1t5v0z2b4c6d8f0g1h3")).toBe("tok [secret]");
    expect(redact("abc_def-0123ghij_klmn-4567opqr_stuv89")).toBe("[secret]");
  });

  it("masks secret-looking segments inside URL paths", () => {
    expect(redact(`/reset/${"a1".repeat(20)}`)).toBe("/reset/[secret]");
    expect(redact(`/api/files/${"q7k2m9x4".repeat(5)}/download`)).toBe(
      "/api/files/[secret]/download",
    );
  });

  it("keeps long lower-case words, slugs and paths without digits readable", () => {
    const slug = "this-is-a-very-long-blog-post-title-slug";
    expect(redact(slug)).toBe(slug);
    const p = "../../../../../../var/www/application/config/secrets";
    expect(redact(p)).toBe(p);
  });

  it("never leaves a named token readable after truncation", () => {
    const token = fake("gh", "p_", ALNUM24, "abcdefghijkl");
    const out = redactInputSnippet(`${"a ".repeat(124)}${token}`);
    expect(out).not.toContain("ghp_");
    expect(out).not.toContain(ALNUM24.slice(0, 8));
  });
});

describe("redact: truncation", () => {
  it("limits input snippets to 256 chars with an ellipsis", () => {
    const out = redactInputSnippet("ab ".repeat(200));
    expect(out.length).toBe(INPUT_SNIPPET_MAX);
    expect(out.endsWith("…")).toBe(true);
  });

  it("limits operation snippets to 160 chars", () => {
    expect(redactOperationSnippet("x ".repeat(200)).length).toBe(OPERATION_SNIPPET_MAX);
  });

  it("does not touch short snippets", () => {
    expect(redactInputSnippet("bob")).toBe("bob");
  });

  it("masks before truncating so a secret at the cut is not partially leaked", () => {
    const secret = "AKIAIOSFODNN7EXAMPLEwJalrXUtnFEMIK7MDENG";
    const out = redactInputSnippet(`${"a ".repeat(120)}${secret}${" b".repeat(50)}`);
    expect(out).not.toContain("AKIA");
  });
});

const fragments = fc.constantFrom(
  "password=",
  "token: ",
  '"api_key":"',
  "@",
  "bob",
  "example.com",
  "eyJ",
  ".",
  "4111 1111 1111 1111",
  "0123456789abcdef",
  "AbC123+/",
  "ghp_",
  "sk_live_",
  "xoxb-",
  "AKIA",
  "-----BEGIN PRIVATE KEY-----",
  "-----END PRIVATE KEY-----",
  "q7k2m9x4w8p3",
  "=",
  " ",
  "'",
  "-",
  "…",
);
const tricky = fc
  .array(fc.oneof(fragments, fc.string({ maxLength: 8 })), { maxLength: 60 })
  .map((parts) => parts.join(""));

describe("redact: properties", () => {
  it("snippets never exceed their limits", () => {
    fc.assert(
      fc.property(fc.oneof(fc.string({ maxLength: 2000 }), tricky), (s) => {
        expect(redactInputSnippet(s).length).toBeLessThanOrEqual(INPUT_SNIPPET_MAX);
        expect(redactOperationSnippet(s).length).toBeLessThanOrEqual(OPERATION_SNIPPET_MAX);
      }),
    );
  });

  it("is idempotent (server re-redaction never changes SDK-redacted text)", () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), tricky), (s) => {
        const once = redact(s);
        expect(redact(once)).toBe(once);
      }),
      { numRuns: 2000 },
    );
  });

  it("runs in linear time on adversarial 64 KB input", () => {
    const inputs = [
      "a@".repeat(32768),
      "1 ".repeat(32768),
      "password=".repeat(7282),
      "A1".repeat(32768),
      "-----BEGIN PRIVATE KEY-----".repeat(2400),
      "ghp_".repeat(16384),
      "xoxb-".repeat(13000),
      "a".repeat(65536),
      "secret".repeat(10000),
      "a.".repeat(32768),
    ];
    for (const s of inputs) {
      // uncapped 64 KB: quadratic backtracking takes > 10 s, linear well under 1 s;
      // best of 3 filters scheduler noise from parallel test files
      let best = Number.POSITIVE_INFINITY;
      for (let k = 0; k < 3; k++) {
        const start = performance.now();
        redact(s);
        best = Math.min(best, performance.now() - start);
      }
      expect(best, s.slice(0, 12)).toBeLessThan(1000);
      expect(redactInputSnippet(s).length).toBeLessThanOrEqual(256);
    }
  });
});
