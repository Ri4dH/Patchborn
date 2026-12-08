import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const CORPORA = fileURLToPath(new URL("../../../../tests/corpora/", import.meta.url));

export interface CorpusFile {
  name: string;
  header: Record<string, string>;
  lines: string[];
}

/** Reads every corpus file in `tests/corpora/<dir>`. */
export function readCorpora(dir: string): CorpusFile[] {
  const base = `${CORPORA}${dir}/`;
  return readdirSync(base)
    .filter((f) => f.endsWith(".txt"))
    .sort()
    .map((name) => {
      const header: Record<string, string> = {};
      const lines: string[] = [];
      for (const line of readFileSync(base + name, "utf8").split("\n")) {
        const m = /^# ([\w-]+): (.*)$/.exec(line);
        if (m?.[1] !== undefined && m[2] !== undefined && lines.length === 0) header[m[1]] = m[2];
        else if (line.length > 0) lines.push(line);
      }
      return { name, header, lines };
    });
}
