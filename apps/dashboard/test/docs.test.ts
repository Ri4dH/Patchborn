import { readFileSync } from "node:fs";
import { ENV_VARS, INPUT_SNIPPET_MAX, RETENTION, SELF_HOSTED_LIMITS } from "@patchborn/shared";
import { describe, expect, it } from "vitest";
import { DOCS, docBySlug } from "../lib/docs/content";
import type { DocPage } from "../lib/docs/types";

const docs09 = readFileSync(
  new URL("../../../docs/09-security-and-privacy.md", import.meta.url),
  "utf8",
);
const text = (d: DocPage | undefined) =>
  (d?.sections ?? [])
    .flatMap((s) => [
      s.heading,
      ...s.body.flatMap((p) => (typeof p === "string" ? [p] : "code" in p ? [p.code] : p.list)),
    ])
    .join("\n");
const privacy = text(docBySlug("privacy"));

describe("public docs reviewed against docs/09 (M5.4)", () => {
  it("states every customer-facing commitment of docs/09", () => {
    const section = docs09.split("## Customer-facing commitments")[1] ?? "";
    const items = section.split(/\n\d+\. /).slice(1);
    // a new commitment in docs/09 must be added to the privacy page (and here)
    expect(items).toHaveLength(4);
    const required: string[][] = [
      ["fails open", "kill switch", `${ENV_VARS.disable}=true`],
      ["never receive request bodies, cookies or full headers"],
      [
        "only processed when auto-fix is enabled",
        "only for the incident",
        `deleted within ${RETENTION.agentSessionDays} days`,
      ],
      ["never merge or deploy code"],
    ];
    for (const phrases of required) for (const p of phrases) expect(privacy).toContain(p);
  });

  it("lists exactly the subprocessors of docs/09", () => {
    const list =
      /subprocessor list \(([^)]+)\)/
        .exec(docs09.replace(/\s+/g, " "))?.[1]
        ?.split(",")
        .map((s) => s.trim()) ?? [];
    expect(list.length).toBeGreaterThan(4);
    const sub = docBySlug("privacy")
      ?.sections.find((s) => s.heading === "Third-party services")
      ?.body.find((p) => typeof p === "object" && "list" in p);
    const names =
      sub && typeof sub === "object" && "list" in sub
        ? sub.list.map((l) => l.split(":")[0]?.replace(".io", ""))
        : [];
    expect(names.sort()).toEqual(list.sort());
  });

  it("quotes the real limits and retention periods", () => {
    expect(privacy).toContain(`at most ${INPUT_SNIPPET_MAX} characters`);
    expect(privacy).toContain(`up to ${SELF_HOSTED_LIMITS.maxRetentionDays} days`);
    expect(privacy).toContain(`${RETENTION.fixOutputDays} days`);
    expect(docs09).toMatch(/7 days by default, up to 90/);
  });

  it("mentions only real environment variables and has the four pages", () => {
    const all = DOCS.map(text).join("\n");
    const known = new Set<string>(Object.values(ENV_VARS));
    for (const m of all.matchAll(new RegExp(`\\b${ENV_VARS.token.split("_")[0]}_[A-Z_]+`, "g")))
      expect(known.has(m[0])).toBe(true);
    expect(DOCS.map((d) => d.slug)).toEqual([
      "quickstart",
      "how-detection-works",
      "privacy",
      "faq",
    ]);
  });
});
