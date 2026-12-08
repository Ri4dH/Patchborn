import { describe, expect, it } from "vitest";
import { BRAND, DEFAULT_ENDPOINT, ENV_VARS, SDK_PACKAGE_NAME } from "../src/brand.js";

describe("brand constants", () => {
  it("holds the brand values from CLAUDE.md", () => {
    expect(BRAND).toEqual({
      name: "Patchborn",
      npmScope: "@patchborn",
      domain: "patchborn.io",
      envPrefix: "PATCHBORN_",
      tokenPrefixLive: "pb_live_",
      tokenPrefixTest: "pb_test_",
    });
  });

  it("derives package name, endpoint and env vars from the brand", () => {
    expect(SDK_PACKAGE_NAME).toBe("@patchborn/node");
    expect(DEFAULT_ENDPOINT).toBe("https://api.patchborn.io");
    expect(Object.values(ENV_VARS).every((v) => v.startsWith(BRAND.envPrefix))).toBe(true);
    expect(ENV_VARS.token).toBe("PATCHBORN_TOKEN");
    expect(Object.keys(ENV_VARS).sort()).toEqual(
      ["configPublicKey", "debug", "disable", "endpoint", "gitSha", "mode", "token"].sort(),
    );
  });
});
