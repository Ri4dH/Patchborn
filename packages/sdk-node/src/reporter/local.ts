import { BRAND } from "@patchborn/shared";
import type { DetectionEvent } from "@patchborn/shared/schemas";
import type { Agent } from "../agent.js";

const WINDOW_MS = 10_000;
const MAX_LINES_PER_WINDOW = 20;
const KEY = BRAND.name.toLowerCase();

/**
 * Local-only mode (no token): each detection becomes one JSON line on stderr, rate-limited
 * to 20 lines per 10 s; suppressed lines are summarized (docs/04 §Local-only mode).
 */
export class LocalReporter {
  private windowStart = 0;
  private lines = 0;
  private suppressed = 0;

  constructor(
    private readonly agent: Agent,
    private readonly now: () => number = Date.now,
  ) {}

  attach(): void {
    this.agent.onDetection((e) => this.report(e));
  }

  report(event: DetectionEvent): void {
    const t = this.now();
    if (t - this.windowStart >= WINDOW_MS) {
      if (this.suppressed > 0) {
        this.agent.log.line(JSON.stringify({ [KEY]: "suppressed", count: this.suppressed }));
      }
      this.windowStart = t;
      this.lines = 0;
      this.suppressed = 0;
    }
    if (this.lines >= MAX_LINES_PER_WINDOW) {
      this.suppressed++;
      return;
    }
    this.lines++;
    this.agent.log.line(JSON.stringify({ [KEY]: event.decision, ...event }));
  }
}
