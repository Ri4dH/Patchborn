/** How to install and test a customer repository (docs/07 step 3). */
export type PackageManager = "npm" | "pnpm" | "yarn";
export type TestRunner = "vitest" | "jest" | "mocha" | "node-test";

export interface ProjectInfo {
  packageManager: PackageManager;
  runner: TestRunner;
  installCmd: string;
  testCmd: string;
  /** Glob for test files (patch validation: a test must be added or modified). */
  testGlob: RegExp;
}

const SAFE_PATH = /^[A-Za-z0-9._@+-]+(?:\/[A-Za-z0-9._@+-]+)*$/;

/** True for a repo-relative path that is safe to put in a shell command. */
export function isSafeRepoPath(p: string): boolean {
  return SAFE_PATH.test(p) && !p.split("/").includes("..") && p.length <= 300;
}

/** Shell single-quoting for values the worker puts into verify.sh. */
export function shq(v: string): string {
  return `'${v.replace(/'/g, "'\\''")}'`;
}

/** Detects package manager (lockfile) and test runner (package.json) without running code. */
export function detectProject(
  packageJson: string | null,
  lockfiles: { pnpm: boolean; yarn: boolean },
): ProjectInfo | null {
  if (packageJson === null) return null;
  let pkg: {
    scripts?: Record<string, string>;
    devDependencies?: Record<string, string>;
    dependencies?: Record<string, string>;
  };
  try {
    pkg = JSON.parse(packageJson) as typeof pkg;
  } catch {
    return null;
  }
  const test = pkg.scripts?.test ?? "";
  if (!test || /no test specified/.test(test)) return null;
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const runner: TestRunner =
    /\bvitest\b/.test(test) || deps.vitest
      ? "vitest"
      : /\bjest\b/.test(test) || deps.jest
        ? "jest"
        : /\bmocha\b/.test(test) || deps.mocha
          ? "mocha"
          : "node-test";
  const packageManager: PackageManager = lockfiles.pnpm ? "pnpm" : lockfiles.yarn ? "yarn" : "npm";
  const installCmd = {
    pnpm: "pnpm install --frozen-lockfile",
    yarn: "yarn install --frozen-lockfile",
    npm: "npm ci",
  }[packageManager];
  const testCmd = { pnpm: "pnpm test", yarn: "yarn test", npm: "npm test" }[packageManager];
  return {
    packageManager,
    runner,
    installCmd,
    testCmd,
    testGlob: /(^|\/)(test|tests|__tests__)\/|\.(test|spec)\.[cm]?[jt]sx?$/,
  };
}

/** Command that runs one test file with the repo's runner (docs/07 §Verification). */
export function singleTestCmd(p: ProjectInfo, testFile: string): string {
  if (!isSafeRepoPath(testFile)) throw new TypeError(`unsafe test path: ${testFile}`);
  const exec = { pnpm: "pnpm exec", yarn: "yarn", npm: "npx --no-install" }[p.packageManager];
  const f = shq(testFile);
  switch (p.runner) {
    case "vitest":
      return `${exec} vitest run ${f}`;
    case "jest":
      return `${exec} jest --runTestsByPath ${f}`;
    case "mocha":
      return `${exec} mocha ${f}`;
    case "node-test":
      return `node --test ${f}`;
  }
}
