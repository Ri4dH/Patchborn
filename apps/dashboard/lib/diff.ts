/** One rendered line of a unified diff. */
export interface DiffLine {
  kind: "file" | "hunk" | "add" | "del" | "context";
  text: string;
}

/** One file of a unified diff. */
export interface DiffFile {
  path: string;
  lines: DiffLine[];
  added: number;
  removed: number;
}

/**
 * Splits a unified diff (`git diff` output) into files and classified lines for display.
 * Pure text processing: agent output is untrusted, so it is only ever rendered as text.
 */
export function parseUnifiedDiff(patch: string): DiffFile[] {
  const files: DiffFile[] = [];
  let cur: DiffFile | null = null;
  for (const raw of patch.split("\n")) {
    if (raw.startsWith("diff --git ")) {
      const m = / b\/(.+)$/.exec(raw);
      cur = { path: m?.[1] ?? raw.slice(11), lines: [], added: 0, removed: 0 };
      files.push(cur);
      continue;
    }
    if (!cur) continue;
    if (/^(index |--- |\+\+\+ |new file mode|deleted file mode|similarity |rename )/.test(raw))
      continue;
    if (raw.startsWith("@@")) cur.lines.push({ kind: "hunk", text: raw });
    else if (raw.startsWith("+")) {
      cur.lines.push({ kind: "add", text: raw });
      cur.added++;
    } else if (raw.startsWith("-")) {
      cur.lines.push({ kind: "del", text: raw });
      cur.removed++;
    } else if (raw.startsWith(" ")) cur.lines.push({ kind: "context", text: raw });
  }
  return files;
}
