import { type ChildProcess, spawn } from "node:child_process";
import net from "node:net";
import { fileURLToPath } from "node:url";

const exampleDir = fileURLToPath(new URL("../../../examples/vulnerable-express/", import.meta.url));

export interface RunningApp {
  baseUrl: string;
  metadataMockPort: number;
  /** Combined stdout + stderr so far. */
  output(): string;
  stop(): Promise<void>;
}

export interface StartAppOptions {
  env: Record<string, string>;
  /** Extra node flags, e.g. ["--import", "@patchborn/node/register"]. */
  nodeArgs?: string[];
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const address = srv.address();
      const port = typeof address === "object" && address ? address.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForHealth(url: string, child: ChildProcess, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`app exited early with code ${child.exitCode}`);
    try {
      const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(1000) });
      if (res.ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("app did not become healthy in time");
}

/** Spawns the built example app (dist/server.js) as a child process on free ports. */
export async function startApp(options: StartAppOptions): Promise<RunningApp> {
  const [port, metadataMockPort] = [await freePort(), await freePort()];
  let out = "";
  const child = spawn(
    process.execPath,
    [...(options.nodeArgs ?? []), "--enable-source-maps", "dist/server.js"],
    {
      cwd: exampleDir,
      env: {
        ...process.env,
        ...options.env,
        PORT: String(port),
        METADATA_MOCK_PORT: String(metadataMockPort),
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  child.stdout?.on("data", (d: Buffer) => {
    out += d.toString();
  });
  child.stderr?.on("data", (d: Buffer) => {
    out += d.toString();
  });
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await waitForHealth(baseUrl, child, 15_000);
  } catch (err) {
    child.kill("SIGKILL");
    throw new Error(`${String(err)}\n--- app output ---\n${out}`);
  }
  return {
    baseUrl,
    metadataMockPort,
    output: () => out,
    stop: () =>
      new Promise((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once("exit", () => resolve());
        child.kill("SIGTERM");
        setTimeout(() => child.kill("SIGKILL"), 3000).unref();
      }),
  };
}
