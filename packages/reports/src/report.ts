import { BRAND, DETECTOR_IDS, type DetectorId } from "@patchborn/shared";
import type { MonthlyReport } from "@patchborn/shared/schemas";
import { type Block, renderPdf } from "./pdf.js";

export const DETECTOR_LABEL: Record<DetectorId, string> = {
  sql_injection: "SQL injection",
  shell_injection: "Shell injection",
  path_traversal: "Path traversal",
  ssrf: "Server-side request forgery",
  nosql_injection: "NoSQL injection (MongoDB)",
  prompt_injection: "Prompt injection (monitor only)",
};

const pct = (part: number, total: number) =>
  total === 0 ? "-" : `${Math.round((part / total) * 100)}%`;

/** Report as layout blocks (shared by the PDF; the web page renders the same data). */
export function reportBlocks(r: MonthlyReport): Block[] {
  const b: Block[] = [
    { kind: "title", text: `${BRAND.name} monthly security report` },
    {
      kind: "text",
      text: `${r.appName} - ${r.month}${r.preliminary ? " (preliminary: month in progress)" : ""}`,
      muted: true,
    },
    {
      kind: "text",
      text: `Generated ${r.generatedAt.slice(0, 16).replace("T", " ")} UTC`,
      muted: true,
    },
    { kind: "heading", text: "Summary" },
    {
      kind: "text",
      text: `${r.attacks.total} attack attempts reached dangerous calls in this app; ${r.attacks.blocked} were blocked (${pct(r.attacks.blocked, r.attacks.total)}). ${r.incidents.opened} new incidents were opened and ${r.incidents.resolved} resolved. ${r.incidents.openAtEnd} remained open at the end of the month.`,
    },
    { kind: "heading", text: "Attacks by class" },
    {
      kind: "row",
      cells: ["Class", "Attempts", "Blocked", "Blocked %"],
      widths: [220, 90, 90, 90],
      bold: true,
    },
    ...(
      Object.entries(r.attacks.byDetector) as [DetectorId, { total: number; blocked: number }][]
    ).map(([d, c]) => ({
      kind: "row" as const,
      cells: [DETECTOR_LABEL[d], String(c.total), String(c.blocked), pct(c.blocked, c.total)],
      widths: [220, 90, 90, 90],
    })),
    { kind: "heading", text: "Fixes" },
    {
      kind: "text",
      text: `${r.fixes.prsOpened} fix pull requests opened, ${r.fixes.prsMerged} merged. Mean time to fix (incident opened to resolved): ${r.fixes.meanTimeToFixHours === null ? "no incidents resolved this month" : `${r.fixes.meanTimeToFixHours} hours`}.`,
    },
    { kind: "heading", text: "Open risks" },
  ];
  if (r.openRisks.length === 0)
    b.push({ kind: "text", text: "No open incidents at the end of the month." });
  else {
    b.push({
      kind: "row",
      cells: ["Class", "Severity", "Route", "Status", "Age", "Blocked"],
      widths: [120, 60, 150, 75, 45, 50],
      bold: true,
    });
    for (const o of r.openRisks) {
      b.push({
        kind: "row",
        cells: [
          DETECTOR_LABEL[o.detector],
          o.severity,
          o.route ?? "-",
          o.status.replace("_", " "),
          `${o.ageDays} d`,
          o.blockedByVirtualPatch ? "yes" : "no",
        ],
        widths: [120, 60, 150, 75, 45, 50],
      });
    }
  }
  b.push({ kind: "heading", text: "Protection coverage" });
  b.push({
    kind: "row",
    cells: ["Environment", "Instances reporting", "Mode (SQL / shell / path / SSRF / NoSQL)"],
    widths: [120, 120, 250],
    bold: true,
  });
  for (const c of r.coverage) {
    const modes = c.modes
      ? DETECTOR_IDS.map((d) => c.modes?.[d] ?? "-").join(" / ")
      : "no instance reported";
    b.push({
      kind: "row",
      cells: [c.environment, String(c.instancesReporting), modes],
      widths: [120, 120, 250],
    });
  }
  b.push({ kind: "space", height: 12 });
  b.push({
    kind: "text",
    muted: true,
    text: `${BRAND.name} runs inside the application and inspects SQL queries, shell commands, file access and outbound requests at the moment they are made. Counts come from detections reported by the SDK; incident and fix data from ${BRAND.name}'s event log.`,
  });
  return b;
}

/** PDF of the monthly report (docs/06: `?format=pdf`). */
export function reportPdf(r: MonthlyReport): Buffer {
  return renderPdf(reportBlocks(r), {
    title: `${r.appName} ${r.month}`,
    footer: `${BRAND.name} - ${r.appName} - ${r.month}`,
  });
}
