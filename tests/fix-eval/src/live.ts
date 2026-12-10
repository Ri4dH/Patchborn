/**
 * Live fix-agent eval (docs/11): real Managed Agents sessions against the dataset repos pushed
 * with `pnpm --filter fix-eval eval:push`. Spends money — runs only with the live opt-in.
 *
 *   <prefix>LIVE_AGENT_TESTS=1 pnpm --filter fix-eval eval [-- --cases a,b] [-- --baseline results/x.json]
 *
 * Needs: ANTHROPIC_API_KEY (or `ant auth login`), FIXER_/VERIFIER_AGENT_ID/_VERSION,
 * FIX_ENVIRONMENT_ID, GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY, FIX_EVAL_OWNER (org holding the
 * case repos) and FIX_EVAL_INSTALLATION_ID (the GitHub App installation on that org).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import Anthropic from "@anthropic-ai/sdk";
import { OctokitGitHubApp } from "@patchborn/github";
import { LIVE_AGENT_TESTS_ENV } from "@patchborn/shared";
import { loadFixAgentConfig, ManagedAgentsRunner, unlimitedQuota } from "@patchborn/worker";
import { loadCases } from "./cases.ts";
import {
  type EvalSummary,
  gate,
  renderMarkdown,
  runCases,
  summarize,
  TARGET_TRUE_FIX_RATE,
} from "./harness.ts";

// pnpm 11 forwards a literal "--" (`pnpm eval -- --cases x`): drop it before parsing
const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === "--" ? argv.slice(1) : argv,
  options: {
    cases: { type: "string" },
    baseline: { type: "string" },
    concurrency: { type: "string", default: "4" },
  },
});

function need(name: string): string {
  const v = process.env[name];
  if (!v) {
    console.error(`missing ${name} (see docs/runbooks/fix-eval.md)`);
    process.exit(2);
  }
  return v;
}

if (process.env[LIVE_AGENT_TESTS_ENV] !== "1") {
  console.error(
    `The live eval calls the Anthropic API and GitHub. Set ${LIVE_AGENT_TESTS_ENV}=1 to run it.`,
  );
  process.exit(2);
}
const config = loadFixAgentConfig(process.env);
if (!config) {
  console.error(
    "fix agent not configured: run scripts/agents-apply.sh --yes and set the FIXER_/VERIFIER_/FIX_ variables",
  );
  process.exit(2);
}
const github = new OctokitGitHubApp({
  appId: need("GITHUB_APP_ID"),
  privateKey: need("GITHUB_APP_PRIVATE_KEY").replace(/\\n/g, "\n"),
});
const target = {
  github,
  owner: need("FIX_EVAL_OWNER"),
  installationId: Number(need("FIX_EVAL_INSTALLATION_ID")),
};
const cases = loadCases(values.cases?.split(","));
const fix = {
  runner: new ManagedAgentsRunner(new Anthropic(), config),
  github,
  config,
  quota: unlimitedQuota,
  sessionTimeoutMs: 60 * 60_000,
};

console.log(
  `running ${cases.length} cases against ${target.owner} (fixer v${config.FIXER_AGENT_VERSION}, verifier v${config.VERIFIER_AGENT_VERSION})`,
);
const results = await runCases(cases, fix, target, Number(values.concurrency));
const summary = summarize(results);
const date = new Date().toISOString().replace(/[:.]/g, "-");
const agentVersion = `${config.FIXER_AGENT_ID}@${config.FIXER_AGENT_VERSION} / ${config.VERIFIER_AGENT_ID}@${config.VERIFIER_AGENT_VERSION}`;
mkdirSync(new URL("../results/", import.meta.url), { recursive: true });
writeFileSync(
  new URL(`../results/${date}.json`, import.meta.url),
  `${JSON.stringify({ agentVersion, summary, results }, null, 2)}\n`,
);
const md = renderMarkdown(summary, results, { date, agentVersion });
writeFileSync(new URL(`../results/${date}.md`, import.meta.url), md);
console.log(md);

const baseline = values.baseline
  ? (JSON.parse(readFileSync(values.baseline, "utf8")) as { summary: EvalSummary }).summary
  : null;
const problems = gate(summary, baseline);
if (summary.trueFixRate < TARGET_TRUE_FIX_RATE)
  console.log(`below the launch target of ${TARGET_TRUE_FIX_RATE * 100}% true fixes`);
for (const p of problems) console.error(`GATE: ${p}`);
process.exit(problems.length > 0 ? 1 : 0);
