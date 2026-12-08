import { sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { StackFrame } from "@patchborn/shared/schemas";

const MAX_FRAMES = 40;
const MAX_APP_FRAMES = 10;
const FRAME_RE = /^\s*at (?:(.*?) \()?(.+?):(\d+):(\d+)\)?$/;

/** A parsed V8 stack line with an absolute path. */
export interface RawFrame {
  file: string;
  line: number;
  column: number;
  function: string | null;
}

/** Parses V8 stack text (already source-mapped by Node when source maps are enabled). */
export function parseStack(stack: string): RawFrame[] {
  const out: RawFrame[] = [];
  for (const line of stack.split("\n")) {
    const m = FRAME_RE.exec(line);
    if (!m) continue;
    let file = m[2] as string;
    if (file.startsWith("file://")) {
      try {
        file = fileURLToPath(file);
      } catch {
        continue;
      }
    }
    let fn: string | null =
      m[1]
        ?.replace(/^(?:async|new) /, "")
        .replace(/ \[as \w+\]$/, "")
        .replace(/^Object\./, "") ?? null;
    if (fn === "" || fn === "<anonymous>" || fn === "Object.<anonymous>") fn = null;
    out.push({ file, line: Number(m[3]), column: Number(m[4]), function: fn });
  }
  return out;
}

/** Directory of the SDK itself (src/ in development, dist/ when built). */
function sdkRoot(): string | null {
  const own = parseStack(new Error().stack ?? "")[0]?.file;
  if (!own) return null;
  for (const marker of [`${sep}dist${sep}`, `${sep}src${sep}`]) {
    const i = own.lastIndexOf(marker);
    if (i !== -1) return own.slice(0, i + marker.length);
  }
  return null;
}

const SDK_ROOT = sdkRoot();

/** True for frames that are not application code: Node internals, dependencies, the SDK. */
export function isAppFrame(file: string, sdk: string | null = SDK_ROOT): boolean {
  if (file.startsWith("node:") || (!file.includes(sep) && !file.includes("/"))) return false;
  if (file.includes(`${sep}node_modules${sep}`) || file.includes("/node_modules/")) return false;
  if (sdk !== null && file.startsWith(sdk)) return false;
  return true;
}

/** Makes a path repo-relative by stripping the working directory, with forward slashes. */
export function relativize(file: string, cwd: string = process.cwd()): string {
  const prefix = cwd.endsWith(sep) ? cwd : cwd + sep;
  const rel = file.startsWith(prefix) ? file.slice(prefix.length) : file;
  return rel.split(sep).join("/").slice(0, 500);
}

/** Filters raw frames to application frames (≤ 10), repo-relative. */
export function toAppFrames(
  frames: RawFrame[],
  sdk: string | null = SDK_ROOT,
  cwd?: string,
): StackFrame[] {
  const out: StackFrame[] = [];
  for (const f of frames) {
    if (!isAppFrame(f.file, sdk)) continue;
    out.push({
      file: relativize(f.file, cwd),
      line: f.line,
      column: f.column,
      function: f.function,
    });
    if (out.length >= MAX_APP_FRAMES) break;
  }
  return out;
}

/**
 * Captures the current stack and returns application frames (docs/04 §Stack capture).
 * Only called on detection, never on the happy path.
 */
export function captureAppFrames(): StackFrame[] {
  const previous = Error.stackTraceLimit;
  Error.stackTraceLimit = MAX_FRAMES;
  let stack = "";
  try {
    const holder: { stack?: string } = {};
    Error.captureStackTrace(holder, captureAppFrames);
    stack = holder.stack ?? "";
  } finally {
    Error.stackTraceLimit = previous;
  }
  return toAppFrames(parseStack(stack));
}
