/**
 * Strict unified-diff parser and applier (git format). No fuzz: a hunk applies only where its
 * context matches exactly, so what the worker validates is exactly what it commits.
 */

export interface Hunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  /** Lines with their prefix: " " context, "+" added, "-" removed. */
  lines: string[];
  /** "\ No newline at end of file" after the last old / new line. */
  noNewlineOld: boolean;
  noNewlineNew: boolean;
}

export interface FileDiff {
  oldPath: string | null; // null for new files
  newPath: string | null; // null for deleted files
  status: "added" | "deleted" | "modified" | "renamed";
  binary: boolean;
  /** Any `old mode`/`new mode`/`new file mode` other than 100644 (exec bit, symlink, …). */
  modeChange: string | null;
  hunks: Hunk[];
}

export class DiffParseError extends Error {
  override readonly name = "DiffParseError";
}

function stripPrefix(p: string, prefix: "a/" | "b/"): string {
  const v = p.replace(/\t.*$/, "");
  if (v === "/dev/null") return v;
  if (!v.startsWith(prefix)) throw new DiffParseError(`path without ${prefix}: ${v}`);
  return v.slice(2);
}

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** Parses a git-style unified diff. Throws {@link DiffParseError} on anything malformed. */
export function parseDiff(text: string): FileDiff[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const files: FileDiff[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] as string;
    if (!line.startsWith("diff --git ")) {
      if (line.trim() === "" || files.length === 0) {
        i++;
        continue;
      }
      throw new DiffParseError(`unexpected line ${i + 1}: ${line.slice(0, 80)}`);
    }
    const f: FileDiff = {
      oldPath: null,
      newPath: null,
      status: "modified",
      binary: false,
      modeChange: null,
      hunks: [],
    };
    const m = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
    if (!m) throw new DiffParseError(`bad diff header: ${line}`);
    f.oldPath = m[1] as string;
    f.newPath = m[2] as string;
    const header = { old: f.oldPath, new: f.newPath };
    i++;
    for (
      ;
      i < lines.length &&
      !(lines[i] as string).startsWith("diff --git ") &&
      !(lines[i] as string).startsWith("@@");
      i++
    ) {
      const h = lines[i] as string;
      if (h.startsWith("new file mode ")) {
        f.status = "added";
        f.oldPath = null;
        if (h !== "new file mode 100644") f.modeChange = h;
      } else if (h.startsWith("deleted file mode ")) {
        f.status = "deleted";
        f.newPath = null;
      } else if (h.startsWith("old mode ") || h.startsWith("new mode ")) f.modeChange = h;
      else if (h.startsWith("rename from ") || h.startsWith("copy from ")) f.status = "renamed";
      else if (h.startsWith("Binary files ") || h === "GIT binary patch") f.binary = true;
      else if (h.startsWith("--- ")) {
        const p = stripPrefix(h.slice(4), "a/");
        f.oldPath = p === "/dev/null" ? null : p;
      } else if (h.startsWith("+++ ")) {
        const p = stripPrefix(h.slice(4), "b/");
        f.newPath = p === "/dev/null" ? null : p;
      } else if (
        h.startsWith("index ") ||
        h.startsWith("similarity index") ||
        h.startsWith("rename to ") ||
        h.startsWith("copy to ") ||
        h.startsWith("dissimilarity index")
      ) {
        // informational
      } else if (h.trim() !== "")
        throw new DiffParseError(`unexpected header line: ${h.slice(0, 80)}`);
    }
    // `git apply` uses the header names; the PR is built from ---/+++. They must agree, so
    // the verified change and the committed change are the same files (security pass).
    if (
      (f.oldPath !== null && f.oldPath !== header.old) ||
      (f.newPath !== null && f.newPath !== header.new)
    )
      throw new DiffParseError(
        `file names in ---/+++ differ from the diff header: ${line.slice(0, 120)}`,
      );
    while (i < lines.length && (lines[i] as string).startsWith("@@")) {
      const hm = HUNK_RE.exec(lines[i] as string);
      if (!hm) throw new DiffParseError(`bad hunk header: ${lines[i]}`);
      const hunk: Hunk = {
        oldStart: Number(hm[1]),
        oldLines: hm[2] === undefined ? 1 : Number(hm[2]),
        newStart: Number(hm[3]),
        newLines: hm[4] === undefined ? 1 : Number(hm[4]),
        lines: [],
        noNewlineOld: false,
        noNewlineNew: false,
      };
      i++;
      let oldSeen = 0;
      let newSeen = 0;
      while (
        i < lines.length &&
        (oldSeen < hunk.oldLines ||
          newSeen < hunk.newLines ||
          (lines[i] as string).startsWith("\\"))
      ) {
        const l = lines[i] as string;
        if (l.startsWith("\\")) {
          const prev = hunk.lines[hunk.lines.length - 1] ?? " ";
          if (prev.startsWith("-")) hunk.noNewlineOld = true;
          else if (prev.startsWith("+")) hunk.noNewlineNew = true;
          else {
            hunk.noNewlineOld = true;
            hunk.noNewlineNew = true;
          }
          i++;
          continue;
        }
        const k = l[0];
        if (k === " " || l === "") {
          oldSeen++;
          newSeen++;
          hunk.lines.push(l === "" ? " " : l);
        } else if (k === "-") {
          oldSeen++;
          hunk.lines.push(l);
        } else if (k === "+") {
          newSeen++;
          hunk.lines.push(l);
        } else throw new DiffParseError(`bad hunk line: ${l.slice(0, 80)}`);
        i++;
      }
      if (oldSeen !== hunk.oldLines || newSeen !== hunk.newLines)
        throw new DiffParseError("hunk line counts do not match its header");
      f.hunks.push(hunk);
    }
    files.push(f);
  }
  if (files.length === 0) throw new DiffParseError("empty diff");
  return files;
}

/** Applies one file's hunks to its original content (null for new files). Exact context only. */
export function applyFileDiff(original: string | null, f: FileDiff): string | null {
  if (f.binary) throw new DiffParseError("binary patches are not supported");
  if (f.status === "deleted") return null;
  const hadFinalNewline = original === null ? true : original.endsWith("\n");
  const src =
    original === null || original === ""
      ? []
      : (hadFinalNewline ? original.slice(0, -1) : original).split("\n");
  const out: string[] = [];
  let pos = 0; // index into src
  let finalNewline = hadFinalNewline;
  for (const h of f.hunks) {
    const start = h.oldLines === 0 ? h.oldStart : h.oldStart - 1;
    if (start < pos || start > src.length)
      throw new DiffParseError("hunk out of order or out of range");
    out.push(...src.slice(pos, start));
    pos = start;
    for (const l of h.lines) {
      const body = l.slice(1);
      if (l[0] === "+") out.push(body);
      else {
        if (src[pos] !== body) throw new DiffParseError(`context mismatch at line ${pos + 1}`);
        if (l[0] === " ") out.push(body);
        pos++;
      }
    }
    if (h.noNewlineNew) finalNewline = false;
    else if (h.noNewlineOld) finalNewline = true;
  }
  out.push(...src.slice(pos));
  if (out.length === 0) return "";
  return out.join("\n") + (finalNewline ? "\n" : "");
}

/** Added and removed lines of a file (without prefixes). */
export function changedLines(f: FileDiff): { added: string[]; removed: string[] } {
  const added: string[] = [];
  const removed: string[] = [];
  for (const h of f.hunks) {
    for (const l of h.lines) {
      if (l[0] === "+") added.push(l.slice(1));
      else if (l[0] === "-") removed.push(l.slice(1));
    }
  }
  return { added, removed };
}

/** The path a file has after the patch (or before, for deletions). */
export function filePath(f: FileDiff): string {
  return (f.newPath ?? f.oldPath) as string;
}
