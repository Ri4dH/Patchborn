import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SDK_VERSION } from "../src/sdk-version.js";

describe("SDK_VERSION", () => {
  it("matches the SDK package version (onboarding PRs install it)", () => {
    const pkg = JSON.parse(
      readFileSync(new URL("../../sdk-node/package.json", import.meta.url), "utf8"),
    ) as { version: string };
    expect(SDK_VERSION).toBe(pkg.version);
  });
});
