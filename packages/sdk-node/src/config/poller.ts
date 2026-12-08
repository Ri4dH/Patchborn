import { createHash } from "node:crypto";
import { hostname } from "node:os";
import type { Agent } from "../agent.js";
import { backoffDelay } from "../reporter/reporter.js";
import { retryAfterMs, type Transport } from "../reporter/transport.js";
import { SDK_VERSION } from "../version.js";
import type { ConfigCache } from "./cache.js";
import { type ConfigPublicKey, type SignedSdkConfig, verifySignedConfig } from "./verify.js";

export interface PollerOptions {
  intervalMs?: number;
  firstDelayMs?: number;
  now?: () => number;
  random?: () => number;
}

/** Heartbeat body (docs/10 HeartbeatRequest). */
export function buildHeartbeat(
  agent: Agent,
  hostnameHash: string,
  now: number,
): Record<string, unknown> {
  const status = agent.status();
  return {
    instanceId: agent.instanceId,
    sdkVersion: SDK_VERSION,
    nodeVersion: process.version,
    framework: [...agent.frameworks.values()]
      .filter((f) => ["express", "fastify", "next"].includes(f.name))
      .map((f) => ({ name: f.name, version: f.version })),
    libraries: [...agent.libraries.values()].slice(0, 50),
    gitSha: agent.gitSha,
    hostnameHash,
    configVersion: agent.config.version,
    mode: status.modes,
    uptimeSec: Math.max(0, Math.floor((now - agent.startedAt) / 1000)),
    counters: { ...status.counters, p99InspectMicros: agent.takeInspectP99() },
    routes: agent.takeRoutes(),
  };
}

/**
 * Heartbeats every 60 s (±10% jitter), applies verified configs, keeps the last good one on
 * any failure (docs/04 §Config poller). Invalid signatures are counted, never applied.
 */
export class ConfigPoller {
  private timer: NodeJS.Timeout | null = null;
  private failures = 0;
  private stopped = false;
  private readonly hostnameHash: string;
  private readonly o: Required<PollerOptions>;

  constructor(
    private readonly agent: Agent,
    private readonly transport: Transport,
    private readonly keys: readonly ConfigPublicKey[],
    private readonly cache: ConfigCache | null,
    opts: PollerOptions = {},
  ) {
    this.o = {
      intervalMs: 60_000,
      firstDelayMs: 1_000,
      now: Date.now,
      random: Math.random,
      ...opts,
    };
    this.hostnameHash = createHash("sha256").update(hostname()).digest("hex").slice(0, 16);
  }

  /** Applies the cached config from a previous run, if it still verifies. */
  loadCached(): boolean {
    const cached = this.cache?.load();
    const config = cached ? verifySignedConfig(cached, this.keys, this.o.now()) : null;
    if (config) this.agent.applyConfig(config);
    return config !== null;
  }

  start(): void {
    this.schedule(this.o.firstDelayMs);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  private schedule(ms: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => void this.tick(), ms);
    this.timer.unref();
  }

  private async tick(): Promise<void> {
    const delay = await this.heartbeat();
    this.schedule(delay);
  }

  /** One heartbeat; returns the delay before the next one. Never rejects. */
  async heartbeat(): Promise<number> {
    // 54–60 s: jitter below the interval so a config change (kill switch) lands within 60 s (ADR-0011)
    const jittered = Math.round(this.o.intervalMs * (0.9 + 0.1 * this.o.random()));
    try {
      const headers: Record<string, string> = {};
      if (this.agent.config.version !== null)
        headers["if-none-match"] = `"${this.agent.config.version}"`;
      const res = await this.transport.post(
        "/v1/sdk/heartbeat",
        buildHeartbeat(this.agent, this.hostnameHash, this.o.now()),
        headers,
      );
      if (res.status === 304) {
        this.failures = 0;
        return jittered;
      }
      if (res.status === 200) {
        this.failures = 0;
        const signed = JSON.parse(res.body) as unknown;
        const config = verifySignedConfig(signed, this.keys, this.o.now());
        if (config === null) {
          this.agent.counters.configSignatureErrors++;
          this.agent.log.debug(
            "config rejected (signature, shape or expiry); keeping last good config",
          );
          return jittered;
        }
        this.agent.applyConfig(config);
        void this.cache?.save(signed as SignedSdkConfig).catch(() => {});
        return jittered;
      }
      if (res.status === 429) return retryAfterMs(res.headers) ?? jittered;
      if (res.status === 401)
        this.agent.log.warn(
          "SDK token rejected by the cloud; protection continues with the last config",
        );
      throw new Error(`heartbeat: HTTP ${res.status}`);
    } catch (err) {
      this.agent.log.debug(`heartbeat failed: ${err instanceof Error ? err.message : String(err)}`);
      return Math.max(jittered, backoffDelay(this.failures++, this.o.random));
    }
  }
}
