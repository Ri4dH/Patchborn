// SDK soak test (production readiness, docs/12): the built SDK in block mode under constant
// benign + attack load for SOAK_MINUTES. Fails when the SDK records an internal error, the
// app stops answering, a benign request fails, an attack is not blocked, or memory keeps
// growing after warm-up.
//   pnpm --filter @patchborn/node build
//   SOAK_MINUTES=10 [DATABASE_URL=postgres://…] node soak/run.mjs
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import autocannon from "autocannon";

const MINUTES = Number(process.env.SOAK_MINUTES ?? "10");
const WARMUP_MIN = Math.min(5, Math.max(1, Math.floor(MINUTES / 5)));
const dir = fileURLToPath(new URL(".", import.meta.url));

const child = spawn(
  process.execPath,
  ["--expose-gc", "--import", "../dist/register.js", "server.mjs"],
  {
    cwd: dir,
    env: { ...process.env, PATCHBORN_MODE: "block", PATCHBORN_TOKEN: "", PORT: "0" }, // brand-check: allow (standalone script, no workspace imports)
    stdio: ["ignore", "pipe", "pipe"],
  },
);
let stderrTail = "";
child.stderr.on("data", (d) => {
  stderrTail = (stderrTail + d).slice(-4000);
});
const port = await new Promise((resolve, reject) => {
  child.stdout.on("data", (d) => {
    const m = /READY (\d+)/.exec(String(d));
    if (m) resolve(Number(m[1]));
  });
  child.on("exit", (c) => reject(new Error(`server exited (${c}) before ready\n${stderrTail}`)));
});
const url = `http://127.0.0.1:${port}`;
const status = async () => (await fetch(`${url}/status`)).json();
const { upstreamPort } = await status();
const json = { "content-type": "application/json" };

/** [request, expected status]: benign → 200, attack → 403 (blocked by the SDK). */
const MIX = [
  [{ method: "GET", path: "/files?name=a.txt" }, 200],
  [{ method: "GET", path: "/files?name=../../etc/passwd" }, 403],
  [
    {
      method: "POST",
      path: "/ping?safe=1",
      headers: json,
      body: JSON.stringify({ host: "example.com; id" }),
    },
    200,
  ],
  [
    { method: "POST", path: "/ping", headers: json, body: JSON.stringify({ host: "example.com" }) },
    200,
  ],
  [{ method: "POST", path: "/ping", headers: json, body: JSON.stringify({ host: "x; id" }) }, 403],
  [{ method: "POST", path: "/fetch", headers: json, body: "{}" }, 200],
  [
    {
      method: "POST",
      path: "/fetch",
      headers: json,
      body: JSON.stringify({ url: `http://127.0.0.1:${upstreamPort}/` }),
    },
    403,
  ],
  ...(process.env.DATABASE_URL
    ? [
        [{ method: "GET", path: "/users?sort=name" }, 200],
        [
          { method: "GET", path: `/users?sort=${encodeURIComponent("CAST((SELECT 'x') AS int)")}` },
          403,
        ],
      ]
    : []),
];

/** Checks every request kind once (correctness), outside the load generator. */
async function checkMix() {
  for (const [r, want] of MIX) {
    const res = await fetch(`${url}${r.path}`, {
      method: r.method,
      headers: r.headers,
      body: r.body,
    });
    await res.text();
    if (res.status !== want)
      throw new Error(`${r.method} ${r.path}: HTTP ${res.status}, expected ${want}`);
  }
}

const samples = [];
const failures = [];
const deadline = Date.now() + MINUTES * 60_000;
let minute = 0;
try {
  while (Date.now() < deadline) {
    await checkMix();
    const r = await autocannon({
      url,
      connections: 16,
      duration: Math.max(1, Math.min(55, Math.round((deadline - Date.now()) / 1000))),
      requests: MIX.map(([req]) => req),
    });
    if (r.errors > 0 || r.timeouts > 0)
      failures.push(`minute ${minute}: ${r.errors} errors, ${r.timeouts} timeouts`);
    if (r["5xx"] > 0) failures.push(`minute ${minute}: ${r["5xx"]} HTTP 5xx responses`);
    const s = await status();
    samples.push({
      minute,
      rss: s.mem.rss,
      heap: s.mem.heapUsed,
      rps: Math.round(r.requests.average),
      ...s.sdk.counters,
    });
    const last = samples.at(-1);
    console.log(
      `min ${minute}: ${last.rps} req/s, rss ${(last.rss / 1e6).toFixed(1)} MB, heap ${(last.heap / 1e6).toFixed(1)} MB, blocks ${last.blocks}, internal errors ${last.internalErrors}`,
    );
    if (last.internalErrors > 0) {
      failures.push(`SDK internal errors: ${last.internalErrors}`);
      break;
    }
    minute++;
  }
} catch (e) {
  failures.push(String(e?.stack ?? e));
} finally {
  child.kill();
}

// memory: median heap of the minutes after warm-up, first third vs last third
const steady = samples.filter((s) => s.minute >= WARMUP_MIN).map((s) => s.heap);
if (steady.length >= 6) {
  const third = Math.floor(steady.length / 3);
  const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  const early = median(steady.slice(0, third));
  const late = median(steady.slice(-third));
  const growthMb = (late - early) / 1e6;
  console.log(
    `heap after warm-up: ${(early / 1e6).toFixed(1)} → ${(late / 1e6).toFixed(1)} MB (${growthMb.toFixed(1)} MB)`,
  );
  if (growthMb > 10) failures.push(`heap grew ${growthMb.toFixed(1)} MB after warm-up`);
}
if (failures.length > 0) {
  console.error(`SOAK FAILED\n${failures.join("\n")}\n--- server stderr (tail) ---\n${stderrTail}`);
  process.exit(1);
}
console.log(
  `SOAK OK: ${minute} minutes, ${samples.at(-1)?.blocks ?? 0} attacks blocked, 0 internal errors`,
);
