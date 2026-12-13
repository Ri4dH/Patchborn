import { BRAND, ENV_VARS } from "@patchborn/shared";
import { describe, expect, it } from "vitest";
import { readEnv } from "../src/config/env.js";

describe("readEnv", () => {
  it("uses defaults for an empty environment", () => {
    expect(readEnv({})).toEqual({
      token: null,
      endpoint: null,
      modeOverride: null,
      gitShaOverride: null,
      debug: false,
      disabled: false,
    });
  });

  it("reads every variable", () => {
    const env = readEnv({
      [ENV_VARS.token]: " tok ",
      [ENV_VARS.endpoint]: "http://localhost:4000/",
      [ENV_VARS.mode]: "BLOCK",
      [ENV_VARS.gitSha]: "abc1234",
      [ENV_VARS.debug]: "1",
      [ENV_VARS.disable]: "yes",
    });
    expect(env).toEqual({
      token: "tok",
      endpoint: "http://localhost:4000",
      modeOverride: "block",
      gitShaOverride: "abc1234",
      debug: true,
      disabled: true,
    });
  });

  it("ignores invalid modes and falsy flags", () => {
    const env = readEnv({
      [ENV_VARS.mode]: "panic",
      [ENV_VARS.disable]: "false",
      [ENV_VARS.token]: "",
    });
    expect(env.modeOverride).toBeNull();
    expect(env.disabled).toBe(false);
    expect(env.token).toBeNull();
  });

  it("has no default endpoint: a token alone never sends data to a host the user did not name", () => {
    const env = readEnv({ [ENV_VARS.token]: `${BRAND.tokenPrefixTest}x` });
    expect(env.endpoint).toBeNull();
  });
});
