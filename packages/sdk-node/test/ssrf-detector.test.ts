import { describe, expect, it } from "vitest";
import { analyzeUrl } from "../src/detectors/ssrf.js";
import type { UserInput } from "../src/inputs/types.js";
import { isMetadataAddress, isPrivateIp, parseIPv6 } from "../src/util/ip.js";

const body = (value: string): UserInput[] => [{ source: "body", path: "url", value }];
const analyze = (url: string, inputs: UserInput[], allowlist: string[] = []) =>
  analyzeUrl({ kind: "url", url, allowlist }, inputs);

describe("private ranges (docs/05)", () => {
  it.each([
    "0.0.0.0",
    "10.1.2.3",
    "100.64.0.1",
    "127.0.0.1",
    "169.254.169.254",
    "172.16.5.4",
    "172.31.255.255",
    "192.0.0.8",
    "192.168.1.1",
    "198.18.0.1",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "64:ff9b::a00:1",
    "fd00:ec2::254",
  ])("%s is private", (ip) => expect(isPrivateIp(ip)).toBe(true));

  it.each([
    "8.8.8.8",
    "1.1.1.1",
    "172.32.0.1",
    "100.128.0.1",
    "2001:4860:4860::8888",
    "::ffff:8.8.8.8",
    "64:ff9b::808:808",
  ])("%s is public", (ip) => expect(isPrivateIp(ip)).toBe(false));

  it("knows cloud metadata addresses", () => {
    for (const a of [
      "169.254.169.254",
      "fd00:ec2::254",
      "metadata.google.internal",
      "::ffff:169.254.169.254",
    ]) {
      expect(isMetadataAddress(a)).toBe(true);
    }
    expect(isMetadataAddress("169.254.1.1")).toBe(false);
  });

  it("parses IPv6 forms", () => {
    expect(parseIPv6("::1")).toEqual([0, 0, 0, 0, 0, 0, 0, 1]);
    expect(parseIPv6("::ffff:1.2.3.4")).toEqual([0, 0, 0, 0, 0, 0xffff, 0x102, 0x304]);
    expect(parseIPv6("1:2:3")).toBeNull();
  });
});

describe("SSRF analysis: docs/05 vectors", () => {
  it("not user-influenced → safe", () => {
    expect(analyze("https://api.stripe.com/v1", body("hello")).kind).toBe("safe");
  });

  it("metadata IP literal → detect critical", () => {
    const a = analyze(
      "http://169.254.169.254/latest/meta-data",
      body("http://169.254.169.254/latest/meta-data"),
    );
    expect(a.kind).toBe("detect");
    if (a.kind === "detect")
      expect(a.result).toMatchObject({ reason: "SSRF_METADATA", severity: "critical" });
  });

  it("decimal IP normalized by URL parsing → detect", () => {
    const a = analyze(new URL("http://2130706433/").href, body("http://2130706433/"));
    expect(a.kind).toBe("detect");
    if (a.kind === "detect") expect(a.result.reason).toBe("SSRF_PRIVATE_IP");
  });

  it("public URL from input with a hostname → deferred to connect time", () => {
    expect(
      analyze("https://img.example.com/a.png", body("https://img.example.com/a.png")),
    ).toMatchObject({
      kind: "defer",
      hostname: "img.example.com",
    });
  });

  it("allowlisted host → safe (exact and wildcard)", () => {
    expect(
      analyze("https://hooks.partner.com/x", body("https://hooks.partner.com/x"), [
        "hooks.partner.com",
      ]).kind,
    ).toBe("safe");
    expect(analyze("http://10.0.0.5/", body("http://10.0.0.5/"), ["10.0.0.5"]).kind).toBe("safe");
    expect(
      analyze("https://a.b.partner.com/x", body("https://a.b.partner.com/x"), ["*.partner.com"])
        .kind,
    ).toBe("safe");
  });

  it("localhost names → detect; header inputs do not influence (ADR-0009)", () => {
    expect(analyze("http://localhost:8080/admin", body("localhost")).kind).toBe("detect");
    expect(analyze("http://api.localhost/", body("http://api.localhost/")).kind).toBe("detect");
    const fromHost: UserInput[] = [{ source: "headers", path: "host", value: "127.0.0.1:3000" }];
    expect(analyze("http://127.0.0.1:3000/internal", fromHost).kind).toBe("safe");
  });

  it("IPv6 literals", () => {
    expect(analyze("http://[::1]:8080/", body("http://[::1]:8080/")).kind).toBe("detect");
    expect(
      analyze("http://[2001:4860:4860::8888]/", body("http://[2001:4860:4860::8888]/")).kind,
    ).toBe("safe");
  });
});
