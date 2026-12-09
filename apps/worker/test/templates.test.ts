import type { IncidentRow } from "@patchborn/db";
import { describe, expect, it } from "vitest";
import { renderIncidentEmail } from "../src/notify/templates.js";

const inc = (origin: string) =>
  ({
    id: "inc_1",
    detector: "sql_injection",
    route: "GET /users",
    appFrame: { file: "src/users.ts", line: 3 },
    blockedCount: 0,
    origin,
  }) as unknown as IncidentRow;

describe("notification copy (docs/08 self-attack)", () => {
  it("self-attack findings say they were found before attackers did", () => {
    const m = renderIncidentEmail(
      "incident_opened",
      inc("self_attack"),
      "shop",
      "https://app.example.test",
      "a@example.test",
    );
    expect(m.subject).toBe(
      "Found before attackers did: SQL injection on GET /users (shop, staging)",
    );
    expect(m.text).toContain("No real attacker was involved");
  });
  it("real attacks keep the attack wording", () => {
    expect(
      renderIncidentEmail("incident_opened", inc("production"), "shop", "https://x", "a@x").subject,
    ).toBe("Detected: SQL injection attempt on GET /users (shop)");
  });
});
