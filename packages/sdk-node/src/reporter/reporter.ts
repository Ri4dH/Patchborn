import type { DetectionEvent, SdkEvent } from "@patchborn/shared/schemas";
import type { Agent } from "../agent.js";
import { retryAfterMs, type Transport } from "./transport.js";

export interface ReporterOptions {
  flushIntervalMs?: number;
  maxBuffer?: number;
  flushAt?: number;
  maxBatch?: number;
  now?: () => number;
  random?: () => number;
}

const MAX_BACKOFF_MS = 5 * 60_000;

/** Exponential backoff with jitter, capped at 5 minutes (docs/04 §Reporter). */
export function backoffDelay(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(attempt, 20));
  return Math.min(MAX_BACKOFF_MS, Math.round(base * (0.5 + random())));
}

/**
 * Batches detection events to `POST /v1/sdk/events` (docs/04 §Reporter): ring buffer of
 * 1,000 (overflow counted as dropped), flush every 10 s, at 100 events, or at once for the
 * first blocked event of a fingerprint; never more than one request in flight.
 */
export class Reporter {
  private buffer: SdkEvent[] = [];
  private inFlight: Promise<void> | null = null;
  private failures = 0;
  private notBefore = 0;
  private disabled = false;
  private timer: NodeJS.Timeout | null = null;
  private readonly blockedSeen = new Set<string>();
  private readonly o: Required<ReporterOptions>;

  constructor(
    private readonly agent: Agent,
    private readonly transport: Transport,
    opts: ReporterOptions = {},
  ) {
    this.o = {
      flushIntervalMs: 10_000,
      maxBuffer: 1000,
      flushAt: 100,
      maxBatch: 500,
      now: Date.now,
      random: Math.random,
      ...opts,
    };
  }

  start(): void {
    this.timer = setInterval(() => void this.flush(), this.o.flushIntervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  get pending(): number {
    return this.buffer.length;
  }

  enqueue(event: DetectionEvent): void {
    if (this.disabled) return;
    if (this.buffer.length >= this.o.maxBuffer) {
      this.buffer.shift(); // ring buffer: the oldest event goes
      this.agent.counters.droppedEvents++;
    }
    this.buffer.push(event);
    let urgent = this.buffer.length >= this.o.flushAt;
    if (event.decision === "blocked" && !this.blockedSeen.has(event.fingerprint)) {
      if (this.blockedSeen.size > 10_000) this.blockedSeen.clear();
      this.blockedSeen.add(event.fingerprint);
      urgent = true; // fast incident creation
    }
    if (urgent) void this.flush();
  }

  /** Queues an event that must reach the cloud now (self-attack `probe_seen`, docs/08). */
  enqueueUrgent(event: SdkEvent): void {
    if (this.disabled) return;
    if (this.buffer.length >= this.o.maxBuffer) {
      this.buffer.shift();
      this.agent.counters.droppedEvents++;
    }
    this.buffer.push(event);
    void this.flush();
  }

  /** Sends one batch if allowed. Never rejects. */
  flush(): Promise<void> {
    if (this.inFlight) return this.inFlight;
    if (this.disabled || this.buffer.length === 0 || this.o.now() < this.notBefore)
      return Promise.resolve();
    const batch = this.buffer.splice(0, this.o.maxBatch);
    this.inFlight = this.send(batch).finally(() => {
      this.inFlight = null;
      // events that piled up while the request was in flight
      if (this.buffer.length >= this.o.flushAt && this.o.now() >= this.notBefore) void this.flush();
    });
    return this.inFlight;
  }

  private async send(batch: SdkEvent[]): Promise<void> {
    try {
      const res = await this.transport.post(
        "/v1/sdk/events",
        {
          instanceId: this.agent.instanceId,
          sentAt: new Date(this.o.now()).toISOString(),
          events: batch,
        },
        {},
        true,
      );
      if (res.status === 202 || res.status === 200) {
        this.failures = 0;
        return;
      }
      if (res.status === 401) {
        this.disabled = true;
        this.agent.counters.droppedEvents += batch.length + this.buffer.length;
        this.buffer = [];
        this.agent.log.warn(
          "SDK token rejected by the cloud; reporting is disabled (protection continues)",
        );
        return;
      }
      if (res.status === 429) {
        this.requeue(batch);
        this.notBefore =
          this.o.now() +
          (retryAfterMs(res.headers) ?? backoffDelay(this.failures++, this.o.random));
        return;
      }
      if (res.status >= 400 && res.status < 500) {
        this.agent.counters.droppedEvents += batch.length; // unacceptable batch: do not retry forever
        return;
      }
      throw new Error(`events: HTTP ${res.status}`);
    } catch (err) {
      this.requeue(batch);
      this.notBefore = this.o.now() + backoffDelay(this.failures++, this.o.random);
      this.agent.log.debug(`reporter: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private requeue(batch: SdkEvent[]): void {
    this.buffer = [...batch, ...this.buffer];
    const excess = this.buffer.length - this.o.maxBuffer;
    if (excess > 0) {
      this.buffer.splice(0, excess);
      this.agent.counters.droppedEvents += excess;
    }
  }

  /** Flushes until empty, a failure, or `timeoutMs` (default 2 s). */
  async drain(timeoutMs = 2000): Promise<void> {
    const deadline = this.o.now() + timeoutMs;
    const timeout = new Promise<void>((r) => setTimeout(r, timeoutMs).unref());
    const loop = (async () => {
      this.notBefore = 0;
      while (this.buffer.length > 0 && this.o.now() < deadline) {
        const before = this.buffer.length;
        await this.flush();
        if (this.buffer.length >= before) break; // failed: requeued
      }
    })();
    await Promise.race([loop, timeout]);
  }
}
