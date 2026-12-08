import { type ChildProcess, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ENV_VARS } from "@patchborn/shared";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import autocannon from "autocannon";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { report, withinBudget } from "./sampler.js";

const FIXTURES = fileURLToPath(new URL("./fixtures/", import.meta.url));
const INIT = fileURLToPath(
  new URL("../../../examples/vulnerable-express/db/postgres-init.sql", import.meta.url),
);

interface App {
  url: string;
  child: ChildProcess;
}

async function startApp(pgUrl: string, withSdk: boolean): Promise<App> {
  const args = [...(withSdk ? ["-r", "@patchborn/node/register"] : []), "--expose-gc", "app.cjs"];
  const child = spawn(process.execPath, args, {
    cwd: FIXTURES,
    env: { ...process.env, BENCH_PG_URL: pgUrl, [ENV_VARS.mode]: "block", [ENV_VARS.token]: "" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const port = await new Promise<number>((resolve, reject) => {
    child.stdout?.once("data", (d: Buffer) =>
      resolve((JSON.parse(d.toString()) as { port: number }).port),
    );
    child.once("exit", (code) => reject(new Error(`bench app exited (${code})`)));
  });
  return { url: `http://127.0.0.1:${port}`, child };
}

async function load(
  url: string,
  amount: number,
  path = "/orders?q=alice&sort=name",
): Promise<{ p50: number; p99: number; rps: number; errors: number }> {
  const r = await autocannon({ url: `${url}${path}`, connections: 10, amount });
  return {
    p50: r.latency.p50,
    p99: r.latency.p99,
    rps: r.requests.total / r.duration,
    errors: r.errors + r.non2xx,
  };
}

interface Mem {
  rss: number;
  heapUsed: number;
  heapTotal: number;
  external: number;
}
async function mem(url: string): Promise<Mem> {
  return (await (await fetch(`${url}/rss`)).json()) as Mem;
}
const mb = (n: number): number => Number((n / 1024 / 1024).toFixed(1));

const median = (xs: number[]): number =>
  [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] as number;

let pg: StartedPostgreSqlContainer;
let base: App;
let sdk: App;

beforeAll(async () => {
  pg = await new PostgreSqlContainer("postgres:16-alpine")
    .withDatabase("example")
    .withCopyFilesToContainer([{ source: INIT, target: "/docker-entrypoint-initdb.d/init.sql" }])
    .start();
  [base, sdk] = await Promise.all([
    startApp(pg.getConnectionUri(), false),
    startApp(pg.getConnectionUri(), true),
  ]);
});

afterAll(async () => {
  for (const a of [base, sdk]) a?.child.kill("SIGTERM");
  await pg?.stop();
  console.log(JSON.stringify({ bench: "http", ...report }, null, 2));
});

describe("static file serving (express.static: fs.stat + createReadStream)", () => {
  it("serves without errors; throughput reported (M2.2)", async () => {
    const path = "/static/app.css";
    await load(base.url, 2000, path);
    await load(sdk.url, 2000, path);
    const rounds: { baseRps: number; sdkRps: number }[] = [];
    for (let i = 0; i < 3; i++) {
      const b = await load(base.url, 5000, path);
      const s = await load(sdk.url, 5000, path);
      expect(b.errors + s.errors).toBe(0);
      rounds.push({ baseRps: b.rps, sdkRps: s.rps });
    }
    const ratio = median(rounds.map((r) => r.sdkRps)) / median(rounds.map((r) => r.baseRps));
    report.static = { rounds, throughputRatio: Number(ratio.toFixed(3)) };
  });
});

describe("end-to-end overhead (realistic Express app, 5 Postgres queries)", () => {
  // Latency here is DB-bound, swings by several ms between identical rounds and autocannon
  // reports whole milliseconds, so it is reported, not asserted; the per-request budget is
  // asserted deterministically in micro.bench.test.ts. Memory: retained heap is asserted,
  // RSS reported (ADR-0006).
  it("serves without errors and retains < 30 MB extra memory", async () => {
    await load(base.url, 2000); // warm up both
    await load(sdk.url, 2000);
    const baseP99: number[] = [];
    const sdkP99: number[] = [];
    const baseP50: number[] = [];
    const sdkP50: number[] = [];
    for (let round = 0; round < 3; round++) {
      const b = await load(base.url, 4000);
      const s = await load(sdk.url, 4000);
      expect(b.errors + s.errors).toBe(0);
      baseP99.push(b.p99);
      sdkP99.push(s.p99);
      baseP50.push(b.p50);
      sdkP50.push(s.p50);
    }
    const deltaMs = median(sdkP99) - median(baseP99);
    const [mb0, ms0] = [await mem(base.url), await mem(sdk.url)];
    const rssDeltaMb = mb(ms0.rss - mb0.rss);
    report.http = {
      baseP50,
      sdkP50,
      baseP99,
      sdkP99,
      p99DeltaMs: deltaMs,
      rssDeltaMb,
      heapUsedDeltaMb: mb(ms0.heapUsed - mb0.heapUsed),
      heapTotalDeltaMb: mb(ms0.heapTotal - mb0.heapTotal),
      externalDeltaMb: mb(ms0.external - mb0.external),
    };
    const retainedMb = mb(ms0.heapUsed + ms0.external - mb0.heapUsed - mb0.external);
    expect(withinBudget(retainedMb, 30), JSON.stringify(report.http)).toBe(true);
  });
});
