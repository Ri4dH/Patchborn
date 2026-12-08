import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  INPUT_SNIPPET_MAX,
  OPERATION_SNIPPET_MAX,
  redact,
  redactInputSnippet,
  redactOperationSnippet,
} from "../src/redact.js";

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
    ];
    for (const s of inputs) {
      const start = performance.now();
      redactInputSnippet(s);
      expect(performance.now() - start).toBeLessThan(50);
    }
  });
});
