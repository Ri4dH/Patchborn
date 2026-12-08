import { describe, expect, it } from "vitest";
import { BRAND } from "../src/brand.js";
import { redact } from "../src/redact.js";
import { isSdkToken, newSdkToken, tokenDisplayPrefix } from "../src/sdk-token.js";

describe("SDK tokens", () => {
  it("have the documented format", () => {
    const live = newSdkToken("live");
    expect(live.startsWith(BRAND.tokenPrefixLive)).toBe(true);
    expect(live).toHaveLength(BRAND.tokenPrefixLive.length + 58);
    expect(isSdkToken(live)).toBe(true);
    expect(isSdkToken(newSdkToken("test"))).toBe(true);
    expect(isSdkToken(`${live}x`)).toBe(false);
  });

  it("are unique, displayable by prefix only and always redacted", () => {
    const t = newSdkToken("live");
    expect(newSdkToken("live")).not.toBe(t);
    expect(tokenDisplayPrefix(t)).toHaveLength(12);
    expect(redact(`token ${t}`)).toBe("token [secret]");
  });
});
