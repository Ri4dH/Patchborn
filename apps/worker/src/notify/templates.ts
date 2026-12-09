import type { IncidentRow } from "@patchborn/db";
import { BRAND, type DetectorId } from "@patchborn/shared";
import type { EmailMessage } from "./email.js";

const NAMES: Record<DetectorId, { plain: string; name: string }> = {
  sql_injection: { plain: "make your database run extra commands", name: "SQL injection" },
  shell_injection: { plain: "run their own commands on your server", name: "Shell injection" },
  path_traversal: {
    plain: "read files outside the folder your app allows",
    name: "Path traversal",
  },
  ssrf: { plain: "make your server call an internal address", name: "SSRF" },
  nosql_injection: {
    plain: "change a database query to read or change records they should not reach",
    name: "NoSQL injection",
  },
  prompt_injection: {
    plain: "take over your AI feature with instructions hidden in their message",
    name: "Prompt injection",
  },
};

export type NotifyKind = "incident_opened" | "fix_proposed" | "needs_human" | "incident_resolved";

function escapeHtml(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string,
  );
}

/**
 * Notification email in plain language (docs/02 F2 + copy guidelines): what happened, what
 * Patchborn did, what is next, whether the user must act. No payloads: those stay in the
 * dashboard (docs/09 T4).
 */
export function renderIncidentEmail(
  kind: NotifyKind,
  inc: IncidentRow,
  appName: string,
  dashboardOrigin: string,
  to: string,
): EmailMessage {
  const d = NAMES[inc.detector as DetectorId] ?? { plain: "attack your app", name: inc.detector };
  const where = inc.route ?? "your app";
  const frame = inc.appFrame as { file?: string; line?: number } | null;
  const location = frame?.file ? ` reached ${frame.file}:${frame.line ?? "?"}` : "";
  const blocked = inc.blockedCount > 0;
  const link = `${dashboardOrigin}/incidents/${inc.id}`;
  const selfAttack = (inc as { origin?: string }).origin === "self_attack";
  const lines: Record<NotifyKind, { subject: string; body: string[] }> = {
    incident_opened: selfAttack
      ? {
          subject: `Found before attackers did: ${d.name} on ${where} (${appName}, staging)`,
          body: [
            `${BRAND.name}'s self-attack on your staging environment showed that someone could ${d.plain}: the ${d.name} test on ${where}${location}.`,
            "No real attacker was involved. Next: if auto-fix is on, a pull request with a fix and a replay test will follow.",
          ],
        }
      : {
          subject: `${blocked ? "Blocked" : "Detected"}: ${d.name} attempt on ${where} (${appName})`,
          body: [
            `Someone tried to ${d.plain}. The ${d.name} attempt on ${where}${location}.`,
            blocked
              ? `${BRAND.name} blocked it.`
              : `${BRAND.name} is watching (monitor mode); the code path is now protected by a virtual patch if auto-shield is on.`,
            "Next: if auto-fix is on, a pull request with a fix and a replay test will follow. You don't need to do anything right now.",
          ],
        },
    fix_proposed: {
      subject: `Fix ready to review: ${d.name} on ${where} (${appName})`,
      body: [
        `${BRAND.name} opened a pull request that fixes the ${d.name} on ${where}, with a test that replays the attack.`,
        "Next: review and merge it. We never merge for you.",
      ],
    },
    needs_human: {
      subject: `Needs you: ${d.name} on ${where} (${appName})`,
      body: [
        `The fix agent could not fix the ${d.name} on ${where} on its own.`,
        `Reason: ${inc.needsHumanReason ?? "see the incident page"}.`,
        "The code path stays blocked by a virtual patch while you look.",
      ],
    },
    incident_resolved: {
      subject: `Resolved: ${d.name} on ${where} (${appName})`,
      body: [
        `The fix is deployed and no attacks were seen during the quiet period.`,
        "The virtual patch was lifted. No action needed.",
      ],
    },
  };
  const { subject, body } = lines[kind];
  const text = [...body, "", `Details: ${link}`].join("\n");
  const html = `<div style="font-family:system-ui,sans-serif;max-width:560px">${body.map((p) => `<p>${escapeHtml(p)}</p>`).join("")}<p><a href="${escapeHtml(link)}">Open the incident</a></p></div>`;
  return { to, subject, text, html };
}
