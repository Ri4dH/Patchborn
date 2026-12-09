import { BRAND, DEFAULT_ENDPOINT, ENV_VARS, SDK_PACKAGE_NAME } from "@patchborn/shared";

/** How the SDK gets loaded before app code (docs/04 §Install). */
export type LoadMethod = "start-script" | "entry-import" | "manual";

export interface OnboardingPlan {
  files: { path: string; content: string }[];
  method: LoadMethod;
  /** What was changed where, for the PR body. */
  changes: string[];
  packageManager: "npm" | "pnpm" | "yarn";
  /** For `manual`: why no load point was found. */
  manualReason: string | null;
}

export type OnboardingResult = OnboardingPlan | { skip: string };

const REGISTER = `${SDK_PACKAGE_NAME}/register`;
const ENTRY_CANDIDATES = [
  "src/server.ts",
  "src/index.ts",
  "src/main.ts",
  "src/app.ts",
  "src/server.js",
  "src/index.js",
  "server.js",
  "index.js",
  "app.js",
  "server.mjs",
  "index.mjs",
];

interface PackageJson {
  type?: string;
  main?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

/** Detects the indentation of a JSON document (default two spaces). */
function indentOf(text: string): string | number {
  const m = /^\{\r?\n([ \t]+)"/.exec(text);
  return m?.[1]?.includes("\t") ? "\t" : (m?.[1]?.length ?? 2);
}

/** Adds the SDK to dependencies, keeping key order (npm sorts dependencies alphabetically). */
function withDependency(pkg: Record<string, unknown>, version: string): Record<string, unknown> {
  const deps = {
    ...((pkg.dependencies ?? {}) as Record<string, string>),
    [SDK_PACKAGE_NAME]: `^${version}`,
  };
  const sorted = Object.fromEntries(Object.entries(deps).sort(([a], [b]) => a.localeCompare(b)));
  if ("dependencies" in pkg) return { ...pkg, dependencies: sorted };
  // place a new "dependencies" block after "scripts" (or at the end)
  const out: Record<string, unknown> = {};
  let placed = false;
  for (const [k, v] of Object.entries(pkg)) {
    out[k] = v;
    if (k === "scripts") {
      out.dependencies = sorted;
      placed = true;
    }
  }
  if (!placed) out.dependencies = sorted;
  return out;
}

/**
 * Adds `--import <sdk>/register` to a start script that launches node (or tsx) once.
 * Returns null when the script is not a single node/tsx launch.
 */
export function withRegisterFlag(script: string): string | null {
  if (script.includes(REGISTER)) return null;
  const launches = script.match(/(^|[\s;&|(])(node|tsx)(?=\s)/g) ?? [];
  if (launches.length !== 1) return null;
  return script.replace(/(^|[\s;&|(])(node|tsx)(?=\s)/, `$1$2 --import ${REGISTER}`);
}

/** Inserts the register import as the first statement (after a shebang / "use strict"). */
export function withRegisterImport(source: string, esm: boolean): string {
  const line = esm ? `import "${REGISTER}";` : `require("${REGISTER}");`;
  const lines = source.split("\n");
  let at = 0;
  if (lines[0]?.startsWith("#!")) at = 1;
  if (/^\s*["']use strict["'];?\s*$/.test(lines[at] ?? "")) at++;
  lines.splice(at, 0, `${line} // ${BRAND.name}: load before any other module`);
  return lines.join("\n");
}

function looksEsm(path: string, source: string, pkg: PackageJson): boolean {
  if (/\.(mjs|mts)$/.test(path)) return true;
  if (/\.(cjs|cts)$/.test(path)) return false;
  if (/^\s*import\s[^(]/m.test(source) || /^\s*export\s/m.test(source)) return true;
  if (/\brequire\s*\(/.test(source)) return false;
  return pkg.type === "module" || /\.tsx?$/.test(path);
}

export function readmeSection(): string {
  return [
    `## Runtime protection (${BRAND.name})`,
    "",
    `This app loads \`${SDK_PACKAGE_NAME}\`, which blocks injection attacks at the dangerous call`,
    `(SQL, shell, file and outbound requests) and reports them to ${BRAND.name}.`,
    "",
    `- Set \`${ENV_VARS.token}\` in your hosting provider's environment variables (Settings →`,
    "  Environment). Use the token from the setup page; never commit it.",
    `- Without the token the SDK still protects locally but reports nothing.`,
    `- Emergency off switch: set \`${ENV_VARS.disable}=true\` and restart.`,
    `- Data sent: detections with a redacted snippet (≤ 256 chars) of the matched input — no`,
    `  request bodies, cookies or headers. Endpoint: ${DEFAULT_ENDPOINT}.`,
    "",
  ].join("\n");
}

/**
 * Plans the "Install it for me" PR (docs/02 F1, M5.1): add the dependency, load the SDK
 * before app code (start script flag, else first line of the entry file), and a README note.
 * Pure: reads files through `read`, decides nothing about GitHub.
 */
export async function planOnboarding(
  read: (path: string) => Promise<string | null>,
  sdkVersion: string,
): Promise<OnboardingResult> {
  const pkgText = await read("package.json");
  if (pkgText === null) return { skip: "no package.json at the repository root" };
  let pkg: PackageJson & Record<string, unknown>;
  try {
    pkg = JSON.parse(pkgText) as PackageJson & Record<string, unknown>;
  } catch {
    return { skip: "package.json is not valid JSON" };
  }
  if (pkg.dependencies?.[SDK_PACKAGE_NAME] || pkg.devDependencies?.[SDK_PACKAGE_NAME]) {
    return { skip: `${SDK_PACKAGE_NAME} is already a dependency` };
  }
  const [pnpm, yarn] = await Promise.all([read("pnpm-lock.yaml"), read("yarn.lock")]);
  const packageManager = pnpm !== null ? "pnpm" : yarn !== null ? "yarn" : "npm";
  const files: OnboardingPlan["files"] = [];
  const changes = [`\`package.json\`: add \`${SDK_PACKAGE_NAME}\` ^${sdkVersion} to dependencies`];
  let next: Record<string, unknown> = withDependency(pkg, sdkVersion);
  let method: LoadMethod = "manual";
  let manualReason: string | null = null;

  const start = pkg.scripts?.start;
  const flagged = start ? withRegisterFlag(start) : null;
  if (start && flagged) {
    next = { ...next, scripts: { ...(next.scripts as Record<string, string>), start: flagged } };
    method = "start-script";
    changes.push(`\`package.json\` start script: \`${flagged}\``);
  } else {
    const entries = [...(pkg.main ? [pkg.main.replace(/^\.\//, "")] : []), ...ENTRY_CANDIDATES];
    for (const path of entries) {
      const src = await read(path);
      if (src === null) continue;
      if (src.includes(REGISTER)) return { skip: `${path} already loads ${REGISTER}` };
      files.push({ path, content: withRegisterImport(src, looksEsm(path, src, pkg)) });
      method = "entry-import";
      changes.push(`\`${path}\`: load \`${REGISTER}\` on the first line`);
      break;
    }
    if (method === "manual") {
      manualReason = start
        ? `the start script (\`${start}\`) does not launch node directly`
        : "there is no start script and no common entry file";
    }
  }
  const pkgOut = `${JSON.stringify(next, null, indentOf(pkgText))}${pkgText.endsWith("\n") ? "\n" : ""}`;
  files.unshift({ path: "package.json", content: pkgOut });

  const readme = await read("README.md");
  const section = readmeSection();
  files.push({
    path: "README.md",
    content:
      readme === null
        ? `# ${String(pkg.name ?? "app")}\n\n${section}`
        : `${readme.trimEnd()}\n\n${section}`,
  });
  changes.push("`README.md`: how to set the token in your hosting provider");
  return { files, method, changes, packageManager, manualReason };
}
