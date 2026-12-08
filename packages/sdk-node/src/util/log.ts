import { BRAND } from "@patchborn/shared";

const PREFIX = `[${BRAND.name.toLowerCase()}]`;

/** Minimal stderr logger. `debug` lines only print when debug mode is on. */
export class Logger {
  constructor(private readonly debugEnabled: boolean) {}

  debug(message: string): void {
    if (this.debugEnabled) this.write(`${PREFIX} debug: ${message}`);
  }

  warn(message: string): void {
    this.write(`${PREFIX} ${message}`);
  }

  /** Writes a raw line (used for local-only detection JSON). */
  line(text: string): void {
    this.write(text);
  }

  private write(text: string): void {
    try {
      process.stderr.write(`${text}\n`);
    } catch {
      // stderr closed: nothing we can do, never throw into the host app
    }
  }
}
