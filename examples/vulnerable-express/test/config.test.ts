import { describe, expect, it } from "vitest";
import { config } from "../src/config.js";

describe("vulnerable-express safety rails", () => {
  it("binds to localhost by default (this app is exploitable by design)", () => {
    expect(config.host).toBe("127.0.0.1");
  });
});
