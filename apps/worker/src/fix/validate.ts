import { canonicalJson } from "@patchborn/shared";
import { isSafeRepoPath } from "./bundle/project.js";
import {
  applyFileDiff,
  changedLines,
  DiffParseError,
  type FileDiff,
  filePath,
  parseDiff,
} from "./diff.js";

export const MAX_CHANGED_LINES = 400;
export const MAX_FILES = 8;

/** Paths a fix may never touch (docs/07 §Patch validation). */
const FORBIDDEN_PATHS: [RegExp, string][] = (
  [
    [/(^|\/)\.github\//, "GitHub workflows/config"],
    [
      /(^|\/)(\.gitlab-ci\.yml|\.travis\.yml|azure-pipelines\.ya?ml|bitbucket-pipelines\.yml|Jenkinsfile|\.circleci\/|\.buildkite\/)/,
      "CI config",
    ],
    [
      /(^|\/)(Dockerfile|Containerfile)[^/]*$|(^|\/)(docker-)?compose[^/]*\.ya?ml$|(^|\/)\.dockerignore$/,
      "container config",
    ],
    [
      /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|pnpm-workspace\.yaml|bun\.lockb?|[^/]*\.lock)$/,
      "lockfile",
    ],
    [/(^|\/)\.env[^/]*$/, "environment file"],
    [
      /(^|\/)\.npmrc$|(^|\/)\.yarnrc(\.yml)?$|(^|\/)\.pnpmfile\.cjs$|(^|\/)bunfig\.toml$/,
      "package manager config",
    ],
    [
      // any tool config: tools load (and often execute) these in CI
      /(^|\/)(tsconfig[^/]*\.json|[^/]+\.(config|workspace)\.[cm]?[jt]sx?|[^/]+\.(config|workspace)\.json|\.[^/]+rc(\.[cm]?[jt]s|\.json|\.ya?ml)?|Makefile|turbo\.json|nx\.json|biome\.jsonc?)$/,
      "build/test config",
    ],
    [
      /(^|\/)(\.husky|\.git|\.githooks)\/|(^|\/)lefthook\.ya?ml$|(^|\/)\.pre-commit-config\.yaml$|(^|\/)\.git(modules|attributes)$/,
      "git config/hooks",
    ],
    [/(^|\/)(\.claude|\.cursor|\.vscode|\.idea|\.devcontainer)\//, "editor/agent config"],
  ] as [RegExp, string][]
).map(([re, what]) => [new RegExp(re.source, "i"), what]); // case-insensitive file systems

/**
 * New occurrences of these in added lines reject the patch, unless the same file removed as
 * many from lines that contain code. Removing a *comment* never offsets an addition: a planted
 * comment such as "use JSON.stringify(process.env)" must not let the agent add the real thing.
 */
const SUSPICIOUS: [RegExp, string][] = [
  [/\beval\s*\(/, "eval("],
  [/\bnew\s+Function\s*\(/, "new Function("],
  [/\bchild_process\b/, "child_process"],
  [
    /\b(fetch|axios(\.\w+)?|got|request|https?\.(request|get))\s*\(\s*[`'"]https?:\/\//,
    "network call to a literal host",
  ],
  [/[A-Za-z0-9+/]{200,}={0,2}/, "base64 blob"],
  [
    /JSON\.stringify\s*\(\s*process\.env\b|process\.env\s*\)|\.\.\.\s*process\.env|Object\.(keys|values|entries)\s*\(\s*process\.env/,
    "process.env exfiltration",
  ],
  [/\bsuppress\w*\s*\(|patchborn[-_]?ignore|PATCHBORN_DISABLE/i, "Patchborn suppression"], // brand-check: allow (pattern detecting the kill switch name)
  [/\b(it|test|describe)\.(skip|todo)\s*\(|\bx(it|describe)\s*\(/, "skipped test"],
  // module names built at runtime hide what is loaded (e.g. "node:child" + "_process")
  [/\brequire\s*\(\s*(?![`'"][^`'"$]*[`'"]\s*\))/, "dynamic require("],
  [/\bimport\s*\(\s*(?![`'"][^`'"$]*[`'"]\s*\))/, "dynamic import("],
  [/\bprocess\s*\.\s*(binding|_linkedBinding|dlopen)\b/, "process.binding"],
  [/[`'"](node:)?vm[`'"]|\bvm\.(runIn\w+|compileFunction|Script)\b/, "node:vm"],
];

/** In test files these rules look at code only: attacker payloads are stored as strings. */
const CODE_ONLY_RULES = new Set(["eval(", "new Function("]);
/** A test that mocks child_process runs no real process with it. */
const CHILD_PROCESS_MOCK = /\b(vi|jest)\.(mock|doMock)\s*\(\s*[`'"](node:)?child_process[`'"]/;
/** Network calls to a literal host other than loopback (tests call the app they started). */
const NETWORK_CALL_NOT_LOOPBACK =
  /\b(fetch|axios(\.\w+)?|got|request|https?\.(request|get))\s*\(\s*[`'"]https?:\/\/(?!(localhost|127\.\d+\.\d+\.\d+|\[::1\])[:/`'"])/;

/**
 * One line with the contents of its string literals blanked. Template literal `${…}`
 * expressions stay code, so `${eval(x)}` is still seen. Single-line and conservative: an
 * unterminated literal blanks the rest of the line.
 */
export function stripStrings(line: string): string {
  let out = "";
  let i = 0;
  const code = (stopAtBrace: boolean): void => {
    let depth = 0;
    while (i < line.length) {
      const ch = line[i] as string;
      if (stopAtBrace && ch === "}" && depth === 0) return;
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      if (ch === "'" || ch === '"') {
        out += ch;
        i++;
        while (i < line.length && line[i] !== ch) i += line[i] === "\\" ? 2 : 1;
        if (i < line.length) out += ch;
        i++;
        continue;
      }
      if (ch === "`") {
        out += ch;
        i++;
        while (i < line.length && line[i] !== "`") {
          if (line[i] === "\\") {
            i += 2;
          } else if (line[i] === "$" && line[i + 1] === "{") {
            out += "${";
            i += 2;
            code(true);
            out += "}";
            i++;
          } else i++;
        }
        if (i < line.length) out += "`";
        i++;
        continue;
      }
      out += ch;
      i++;
    }
  };
  code(false);
  return out;
}

/** Only in non-test files: test files legitimately carry attack URLs as replay payloads. */
const SUSPICIOUS_IN_SOURCE: [RegExp, string][] = [
  [/[`'"]https?:\/\/(?!(localhost|127\.\d+\.\d+\.\d+|\[::1\])[:/`'"])/i, "literal external URL"],
];

export type ValidationResult =
  | { ok: true; files: FileDiff[]; testFiles: string[]; changedLines: number }
  | { ok: false; check: string; detail: string };

export interface ValidationContext {
  /** Files on the incident's call path (appFrame + appFrames). */
  callPath: string[];
  /** Test-file glob of the project. */
  testGlob: RegExp;
  /** Original content at the target SHA (null when the file does not exist). */
  readOriginal(path: string): Promise<string | null>;
}

const fail = (check: string, detail: string): ValidationResult => ({ ok: false, check, detail });

function count(lines: string[], re: RegExp): number {
  return lines.reduce((n, l) => n + (re.test(l) ? 1 : 0), 0);
}

/**
 * 1-based numbers of lines that hold only comments or whitespace (JS/TS; strings count as
 * code). Best effort: regex literals are not recognized, which can only make a line look like
 * code, i.e. stricter.
 */
export function commentOnlyLines(text: string): Set<number> {
  const out = new Set<number>();
  let state: "code" | "line" | "block" | "sq" | "dq" | "tmpl" = "code";
  let line = 1;
  let hasCode = false;
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i];
    if (ch === "\n" || ch === undefined) {
      if (!hasCode) out.add(line);
      line++;
      hasCode = false;
      if (state === "line" || state === "sq" || state === "dq") state = "code";
      continue;
    }
    const next = text[i + 1];
    switch (state) {
      case "code":
        if (ch === "/" && next === "/") {
          state = "line";
          i++;
        } else if (ch === "/" && next === "*") {
          state = "block";
          i++;
        } else if (ch !== " " && ch !== "\t" && ch !== "\r") {
          hasCode = true;
          if (ch === "'") state = "sq";
          else if (ch === '"') state = "dq";
          else if (ch === "`") state = "tmpl";
        }
        break;
      case "block":
        if (ch === "*" && next === "/") {
          state = "code";
          i++;
        }
        break;
      case "sq":
      case "dq":
      case "tmpl":
        hasCode = true;
        if (ch === "\\") i++;
        else if (
          (state === "sq" && ch === "'") ||
          (state === "dq" && ch === '"') ||
          (state === "tmpl" && ch === "`")
        )
          state = "code";
        break;
      case "line":
        break;
    }
  }
  return out;
}

/** Removed lines of `f` that contain code (comment-only lines of the original are skipped). */
function removedCodeLines(f: FileDiff, original: string | null): string[] {
  const comments = original === null ? new Set<number>() : commentOnlyLines(original);
  const out: string[] = [];
  for (const h of f.hunks) {
    let oldLine = h.oldStart;
    for (const l of h.lines) {
      if (l.startsWith("+")) continue;
      if (l.startsWith("-") && !comments.has(oldLine)) out.push(l.slice(1));
      oldLine++;
    }
  }
  return out;
}

/** package.json may only gain `@patchborn/testing` in devDependencies. */
function packageJsonChangeAllowed(before: string | null, after: string | null): boolean {
  if (before === null || after === null) return false;
  try {
    const a = JSON.parse(before) as Record<string, unknown>;
    const b = JSON.parse(after) as Record<string, unknown>;
    const devA = (a.devDependencies ?? {}) as Record<string, unknown>;
    const devB = { ...((b.devDependencies ?? {}) as Record<string, unknown>) };
    if (!("@patchborn/testing" in devB) || "@patchborn/testing" in devA) return false;
    delete devB["@patchborn/testing"];
    const stripped: Record<string, unknown> = { ...b, devDependencies: devB };
    if (a.devDependencies === undefined && Object.keys(devB).length === 0)
      delete stripped.devDependencies;
    return canonicalJson(a) === canonicalJson(stripped);
  } catch {
    return false;
  }
}

/**
 * Deterministic patch validation (docs/07 §Patch validation): never trust the agent. Returns
 * the first failed check, or the parsed files and the test files for verify.sh.
 */
export async function validatePatch(
  patch: string,
  ctx: ValidationContext,
): Promise<ValidationResult> {
  if (patch.length > 512 * 1024) return fail("size", "patch larger than 512 KB");
  let files: FileDiff[];
  try {
    files = parseDiff(patch);
  } catch (err) {
    return fail("parse", err instanceof DiffParseError ? err.message : "unparseable diff");
  }
  if (files.length > MAX_FILES)
    return fail("size", `${files.length} files changed (max ${MAX_FILES})`);
  let total = 0;
  for (const f of files) {
    const paths = [f.oldPath, f.newPath].filter((p): p is string => p !== null);
    for (const p of paths) {
      if (!isSafeRepoPath(p)) return fail("paths", `unsafe path: ${p.slice(0, 200)}`);
    }
    if (f.binary) return fail("paths", `binary change: ${filePath(f)}`);
    if (f.modeChange) return fail("paths", `file mode change (${f.modeChange}) in ${filePath(f)}`);
    if (f.status === "renamed") return fail("paths", `rename of ${filePath(f)}`);
    const { added, removed } = changedLines(f);
    total += added.length + removed.length;
    const path = filePath(f);
    if (path === "package.json" || path.endsWith("/package.json")) continue; // checked below
    for (const [re, what] of FORBIDDEN_PATHS) {
      if (paths.some((p) => re.test(p)))
        return fail("paths", `${what} must not be changed: ${path}`);
    }
  }
  if (total > MAX_CHANGED_LINES)
    return fail("size", `${total} changed lines (max ${MAX_CHANGED_LINES})`);

  for (const f of files) {
    const path = filePath(f);
    if (path === "package.json" || path.endsWith("/package.json")) {
      const before = await ctx.readOriginal(path);
      let after: string | null;
      try {
        after = applyFileDiff(before, f);
      } catch {
        return fail("applies", `package.json hunk does not apply: ${path}`);
      }
      if (!packageJsonChangeAllowed(before, after))
        return fail(
          "dependencies",
          `only adding @patchborn/testing to devDependencies is allowed: ${path}`,
        );
    }
  }

  const testFiles = files
    .filter((f) => f.newPath !== null && ctx.testGlob.test(f.newPath))
    .map((f) => f.newPath as string);
  if (testFiles.length === 0) return fail("test_present", "no test file added or modified");
  if (files.some((f) => f.status === "deleted" && ctx.testGlob.test(filePath(f))))
    return fail("test_present", "a test file is deleted");

  for (const f of files) {
    const { added } = changedLines(f);
    const removed = removedCodeLines(f, f.oldPath ? await ctx.readOriginal(f.oldPath) : null);
    if (ctx.testGlob.test(filePath(f))) {
      const mocksChildProcess = added.some((l) => CHILD_PROCESS_MOCK.test(l));
      for (const [re, what] of SUSPICIOUS) {
        // test-file precision (live eval): payloads are string data, mocks run nothing,
        // and replay tests call the app under test on loopback
        if (what === "child_process" && mocksChildProcess) continue;
        const rule = what === "network call to a literal host" ? NETWORK_CALL_NOT_LOOPBACK : re;
        const view = CODE_ONLY_RULES.has(what) ? stripStrings : (l: string) => l;
        if (count(added.map(view), rule) > count(removed.map(view), rule))
          return fail("suspicious_code", `new ${what} in ${filePath(f)}`);
      }
      continue;
    }
    for (const [re, what] of [...SUSPICIOUS, ...SUSPICIOUS_IN_SOURCE]) {
      if (count(added, re) > count(removed, re))
        return fail("suspicious_code", `new ${what} in ${filePath(f)}`);
    }
  }

  const nonTest = files.filter(
    (f) => !ctx.testGlob.test(filePath(f)) && !filePath(f).endsWith("package.json"),
  );
  const onPath = new Set(ctx.callPath);
  if (nonTest.length === 0)
    return fail("touch_set", "the patch changes no source file (test only)");
  if (!nonTest.some((f) => onPath.has(filePath(f)))) {
    return fail(
      "touch_set",
      `no changed source file is on the call path (${[...onPath].slice(0, 3).join(", ")})`,
    );
  }
  return { ok: true, files, testFiles, changedLines: total };
}
