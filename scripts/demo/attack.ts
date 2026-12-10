/**
 * `pnpm demo:attack`: sends real attacks to the intentionally vulnerable example app of the
 * local demo (docker-compose.yml) and shows each one blocked by the SDK. Non-destructive: every
 * exploit tries to read a planted canary, nothing is changed.
 *
 *   BASE_URL=http://127.0.0.1:3001 pnpm demo:attack
 */
import { exploits, safeRequests } from "../../tests/e2e/exploits/catalog.ts";

const baseUrl = process.env.BASE_URL ?? "http://127.0.0.1:3001";
const target = { baseUrl, metadataMockPort: Number(process.env.METADATA_MOCK_PORT ?? 9169) };
const tty = process.stdout.isTTY || process.env.FORCE_COLOR === "1";
const c = (code: number) => (s: string) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const [red, green, dim, bold, cyan] = [c(31), c(32), c(2), c(1), c(36)];
const sleep = (ms: number) =>
  new Promise((r) => setTimeout(r, Number(process.env.DEMO_PAUSE_MS ?? ms)));
const LABEL: Record<string, string> = {
  sql_injection: "SQL injection",
  shell_injection: "Shell injection",
  path_traversal: "Path traversal",
  ssrf: "SSRF",
};

try {
  await fetch(`${baseUrl}/search?q=x`, { signal: AbortSignal.timeout(3000) });
} catch {
  console.error(
    `The example app is not reachable at ${baseUrl}. Start the demo first: docker compose up`,
  );
  process.exit(2);
}

console.log(bold(`Attacking the intentionally vulnerable demo app (${baseUrl})\n`));
let blocked = 0;
let exploited = 0;
for (const e of exploits) {
  console.log(`${cyan("→")} ${bold(LABEL[e.detector] ?? e.detector)}  ${dim(e.route)}`);
  console.log(
    `  ${dim("payload")} ${e.payload.replace("<metadata>", String(target.metadataMockPort))}`,
  );
  const r = await e
    .run(target)
    .catch((err: unknown) => ({ succeeded: false, status: 0, evidence: String(err) }));
  if (r.succeeded) {
    exploited++;
    console.log(
      `  ${red("✗ EXPLOITED")} ${dim(`HTTP ${r.status}: ${r.evidence.replace(/\s+/g, " ").slice(0, 80)}`)}\n`,
    );
  } else if (r.status === 403 && r.evidence.includes('"blocked"')) {
    blocked++;
    console.log(
      `  ${green("✓ BLOCKED")} ${dim(`HTTP 403 ${r.evidence.replace(/\s+/g, " ").slice(0, 70)}`)}\n`,
    );
  } else {
    console.log(
      `  ${dim(`not exploited, HTTP ${r.status} (not a block): ${r.evidence.slice(0, 80)}`)}\n`,
    );
  }
  await sleep(350);
}

let benignOk = 0;
for (const s of safeRequests) {
  const res = await fetch(`${baseUrl}${s.path}`).then(
    async (r) => ({ status: r.status, text: await r.text() }),
    () => ({ status: 0, text: "" }),
  );
  if (res.status === 200 && res.text.includes(s.expect)) benignOk++;
}
console.log(
  `${benignOk === safeRequests.length ? green("✓") : red("✗")} ${benignOk}/${safeRequests.length} normal requests still work ${dim("(incl. O'Brien)")}`,
);
console.log(
  bold(
    `\n${blocked}/${exploits.length} attacks blocked${exploited ? red(`, ${exploited} exploited`) : ""}.`,
  ),
);
console.log(`Dashboard: ${cyan("http://localhost:3000")} → "Open the demo"`);
process.exit(blocked === exploits.length && benignOk === safeRequests.length ? 0 : 1);
