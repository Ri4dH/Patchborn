import { randomBytes } from "node:crypto";
import { DETECTOR_IDS, type DetectorId, type Mode, ulid } from "@patchborn/shared";
import type { DetectionEvent, ProbeSeenEvent } from "@patchborn/shared/schemas";
import type { EnvSettings } from "./config/env.js";
import { detectGitSha } from "./config/git-sha.js";
import type { SdkConfig } from "./config/verify.js";
import { Logger } from "./util/log.js";
import { SDK_VERSION } from "./version.js";

/** Internal counters reported in heartbeats (docs/10 HeartbeatRequest.counters). */
export interface Counters {
  requests: number;
  sinkCalls: number;
  detections: number;
  blocks: number;
  internalErrors: number;
  droppedEvents: number;
  configSignatureErrors: number;
}

/** Effective protection settings currently applied (signed config or defaults). */
export interface EffectiveConfig {
  version: number | null;
  modes: Record<DetectorId, Mode>;
  virtualPatches: ReadonlySet<string>;
  ssrfAllowlist: readonly string[];
  ipHashSalt: string | null;
  sampleRate: number;
  killSwitch: boolean;
  /** Self-attack probe keys from the signed config (docs/08); empty unless enabled. */
  probeKeys: readonly Buffer[];
}

/** A library or framework the SDK hooked, reported in heartbeats. */
export interface LoadedLibrary {
  name: string;
  version: string;
}

/** Public status snapshot (`patchborn.status()`). */
export interface AgentStatus {
  installed: boolean;
  enabled: boolean;
  sdkVersion: string;
  instanceId: string | null;
  localOnly: boolean;
  configVersion: number | null;
  modes: Record<DetectorId, Mode>;
  hooks: { cjs: boolean; esm: boolean };
  libraries: LoadedLibrary[];
  counters: Counters;
}

/** Default config before any cloud config is fetched: every detector in `monitor`. */
export function defaultConfig(modeOverride: Mode | null): EffectiveConfig {
  const mode = modeOverride ?? "monitor";
  return {
    version: null,
    modes: Object.fromEntries(DETECTOR_IDS.map((d) => [d, mode])) as Record<DetectorId, Mode>,
    virtualPatches: new Set(),
    ssrfAllowlist: [],
    ipHashSalt: null,
    sampleRate: 1,
    killSwitch: false,
    probeKeys: [],
  };
}

/** The SDK singleton: settings, config, counters and lifecycle. */
export class Agent {
  readonly instanceId = `ins_${ulid()}`;
  readonly startedAt = Date.now();
  readonly log: Logger;
  readonly counters: Counters = {
    requests: 0,
    sinkCalls: 0,
    detections: 0,
    blocks: 0,
    internalErrors: 0,
    droppedEvents: 0,
    configSignatureErrors: 0,
  };
  readonly hooks = { cjs: false, esm: false };
  readonly libraries = new Map<string, LoadedLibrary>();
  readonly frameworks = new Map<string, LoadedLibrary>();
  /** Route map for heartbeats (templates and param names only, never values). */
  readonly routes = new Map<
    string,
    { method: string; template: string; paramNames: string[]; hits: number }
  >();
  private readonly inspectMicros = new Float64Array(512);
  private inspectCount = 0;
  /** Random per-process salt used until the cloud delivers the org salt. */
  readonly localSalt = randomBytes(16).toString("hex");
  config: EffectiveConfig;
  /** Record route templates for the heartbeat route map (cloud mode only). */
  routeDiscovery = false;
  /** Deployed commit, detected once at startup. */
  readonly gitSha: string;
  private readonly listeners = new Set<(event: DetectionEvent) => void>();
  private readonly shutdownHooks = new Set<() => Promise<void>>();

  constructor(readonly env: EnvSettings) {
    this.log = new Logger(env.debug);
    this.config = defaultConfig(env.modeOverride);
    this.gitSha = detectGitSha(env.gitShaOverride);
  }

  /** Subscribes to detection events (reporter, local log, @patchborn/testing). */
  onDetection(listener: (event: DetectionEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Probe run+nonce pairs already reported (one `probe_seen` each). */
  readonly probesSeen = new Set<string>();
  /** Set by install: sends `probe_seen` immediately (ownership handshake, docs/08). */
  probeListener: ((event: ProbeSeenEvent) => void) | null = null;

  emitProbeSeen(event: ProbeSeenEvent): void {
    try {
      this.probeListener?.(event);
    } catch (err) {
      this.internalError("probe listener", err);
    }
  }

  /** Delivers an event to every listener; a throwing listener is counted, never rethrown. */
  emitDetection(event: DetectionEvent): void {
    for (const l of this.listeners) {
      try {
        l(event);
      } catch (err) {
        this.internalError("detection listener", err);
      }
    }
  }

  /** False when the cloud kill switch is on: every wrapper passes straight through. */
  get enabled(): boolean {
    return !this.config.killSwitch;
  }

  /** True without a token or endpoint: detections go to stderr, nothing goes to the network. */
  get localOnly(): boolean {
    return this.env.token === null || this.env.endpoint === null;
  }

  /** Records an internal SDK error (fail-open path). Never throws. */
  internalError(where: string, err: unknown): void {
    this.counters.internalErrors++;
    if (this.env.debug) {
      const msg = err instanceof Error ? err.message : String(err);
      this.log.debug(`internal error in ${where}: ${msg}`);
    }
  }

  /** Mode for a detector: env `off` wins, then virtual patches, then env override, then config. */
  modeFor(detector: DetectorId, fingerprint: string): Mode {
    if (this.env.modeOverride === "off") return "off";
    if (this.config.virtualPatches.has(fingerprint)) return "block";
    return this.env.modeOverride ?? this.config.modes[detector];
  }

  /** Applies a verified cloud config (docs/10 §SdkConfig). */
  applyConfig(c: SdkConfig): void {
    this.config = {
      version: c.version,
      modes: { ...c.modes },
      virtualPatches: new Set(c.virtualPatches),
      ssrfAllowlist: [...c.ssrfAllowlist],
      ipHashSalt: c.ipHashSalt,
      sampleRate: c.sampleRate,
      killSwitch: c.killSwitch,
      probeKeys: c.probe.enabled
        ? c.probe.nonceKeys.map((k) => Buffer.from(k.key, "base64")).filter((b) => b.length >= 16)
        : [],
    };
    this.log.debug(`applied config v${c.version} (kill switch: ${c.killSwitch})`);
  }

  /** Records how long one inspection took (for heartbeat p99). */
  recordInspect(micros: number): void {
    this.inspectMicros[this.inspectCount++ % this.inspectMicros.length] = micros;
  }

  /** p99 of recent inspections in µs, then resets the window. */
  takeInspectP99(): number {
    const n = Math.min(this.inspectCount, this.inspectMicros.length);
    if (n === 0) return 0;
    const sorted = Array.from(this.inspectMicros.subarray(0, n)).sort((a, b) => a - b);
    this.inspectCount = 0;
    return Math.round(sorted[Math.min(n - 1, Math.floor(n * 0.99))] as number);
  }

  /** Counts a request for a route template (route discovery). */
  recordRoute(method: string, template: string, paramNames: string[]): void {
    const key = `${method} ${template}`;
    const r = this.routes.get(key);
    if (r) r.hits++;
    else if (this.routes.size < 1000)
      this.routes.set(key, { method, template, paramNames, hits: 1 });
  }

  /** Up to 200 route observations since the last call (docs/10 HeartbeatRequest.routes). */
  takeRoutes(): { method: string; template: string; paramNames: string[]; hits: number }[] {
    const out = [...this.routes.values()].slice(0, 200);
    for (const r of out) this.routes.delete(`${r.method} ${r.template}`);
    return out;
  }

  /** Starts background work (reporter, config poller). Timers are always `unref()`'d. */
  start(): void {
    // reporter and config poller are attached in M3.3
  }

  /** Best-effort flush of pending events, bounded to 2 s (reporter attaches in M3.3). */
  async shutdown(): Promise<void> {
    await Promise.race([
      Promise.all([...this.shutdownHooks].map((h) => h())),
      new Promise<void>((resolve) => setTimeout(resolve, 2000).unref()),
    ]);
  }

  /** Registers a function awaited by {@link shutdown}. */
  onShutdown(hook: () => Promise<void>): void {
    this.shutdownHooks.add(hook);
  }

  recordLibrary(name: string, version: string, framework = false): void {
    const map = framework ? this.frameworks : this.libraries;
    if (!map.has(name)) map.set(name, { name, version });
  }

  status(): AgentStatus {
    return {
      installed: true,
      enabled: this.enabled,
      sdkVersion: SDK_VERSION,
      instanceId: this.instanceId,
      localOnly: this.localOnly,
      configVersion: this.config.version,
      modes: { ...this.config.modes },
      hooks: { ...this.hooks },
      libraries: [...this.frameworks.values(), ...this.libraries.values()],
      counters: { ...this.counters },
    };
  }
}
