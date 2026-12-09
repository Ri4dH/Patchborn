import type { MonthlyReport } from "@patchborn/shared/schemas";
import { describe, expect, it } from "vitest";
import { renderPdf } from "../src/pdf.js";
import { reportBlocks, reportPdf } from "../src/report.js";

/** Structural check: every xref offset points at "<n> 0 obj", startxref points at xref. */
function assertValidPdf(buf: Buffer): string {
  const s = buf.toString("latin1");
  expect(s.startsWith("%PDF-1.4\n")).toBe(true);
  expect(s.trimEnd().endsWith("%%EOF")).toBe(true);
  const startxref = Number(/startxref\n(\d+)\n%%EOF/.exec(s)?.[1]);
  expect(s.slice(startxref, startxref + 4)).toBe("xref");
  const entries = [...s.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) =>
    Number(m[1]),
  );
  for (const [i, off] of entries.entries()) {
    expect(s.slice(off, off + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`);
  }
  for (const m of s.matchAll(/<< \/Length (\d+) >>\nstream\n/g)) {
    const at = (m.index ?? 0) + m[0].length;
    expect(s.slice(at + Number(m[1]), at + Number(m[1]) + 10)).toBe("\nendstream");
  }
  return s;
}

/** All shown text, lines joined with spaces (unescaped). */
const shown = (s: string) =>
  [...s.matchAll(/\((.*?)(?<!\\)\) Tj/g)]
    .map((m) => (m[1] ?? "").replace(/\\([()\\])/g, "$1"))
    .join(" ");

const report: MonthlyReport = {
  appId: "app_1",
  appName: "Shop (prod)",
  month: "2026-11",
  generatedAt: "2026-12-01T06:00:00.000Z",
  preliminary: false,
  attacks: {
    total: 42,
    blocked: 40,
    byDetector: {
      sql_injection: { total: 30, blocked: 30 },
      shell_injection: { total: 2, blocked: 0 },
      path_traversal: { total: 10, blocked: 10 },
      ssrf: { total: 0, blocked: 0 },
      nosql_injection: { total: 0, blocked: 0 },
      prompt_injection: { total: 0, blocked: 0 },
    },
  },
  incidents: { opened: 3, resolved: 2, openAtEnd: 1 },
  fixes: { prsOpened: 2, prsMerged: 2, meanTimeToFixHours: 31.5 },
  openRisks: [
    {
      incidentId: "inc_1",
      detector: "shell_injection",
      severity: "critical",
      route: "POST /convert",
      status: "fix_proposed",
      ageDays: 4,
      blockedByVirtualPatch: true,
    },
  ],
  coverage: [
    {
      environment: "production",
      instancesReporting: 3,
      modes: {
        sql_injection: "block",
        shell_injection: "monitor",
        path_traversal: "block",
        ssrf: "monitor",
      },
    },
  ],
};

describe("PDF writer (M5.3)", () => {
  it("writes a structurally valid PDF with the report's numbers", () => {
    const s = assertValidPdf(reportPdf(report));
    const text = shown(s);
    for (const t of [
      "Shop (prod) - 2026-11",
      "42 attack attempts",
      "40 were blocked (95%)",
      "SQL injection",
      "Mean time to fix",
      "31.5 hours",
      "POST /convert",
      "block / monitor / block / monitor",
    ]) {
      expect(text).toContain(t);
    }
    expect(s).toContain("/Count 1");
  });

  it("escapes PDF syntax and maps non-Latin-1 text", () => {
    const s = assertValidPdf(
      renderPdf([{ kind: "text", text: "a\\b (c) — “q” ✓ 日本" }], { title: "t", footer: "f" }),
    );
    expect(s).toContain('(a\\\\b \\(c\\) - "q" ? ??) Tj');
  });

  it("breaks pages for long reports", () => {
    const many = {
      ...report,
      openRisks: Array.from({ length: 120 }, (_, i) => ({
        ...report.openRisks[0],
        incidentId: `inc_${i}`,
      })),
    } as MonthlyReport;
    const s = assertValidPdf(reportPdf(many));
    expect(Number(/\/Count (\d+)/.exec(s)?.[1])).toBeGreaterThanOrEqual(3);
    expect(s).toMatch(/page 3 of \d/);
  });

  it("preliminary and empty months say so", () => {
    const blocks = reportBlocks({
      ...report,
      preliminary: true,
      openRisks: [],
      fixes: { ...report.fixes, meanTimeToFixHours: null },
    });
    const text = blocks.map((b) => ("text" in b ? b.text : "")).join("\n");
    expect(text).toContain("preliminary");
    expect(text).toContain("No open incidents");
    expect(text).toContain("no incidents resolved this month");
  });
});
