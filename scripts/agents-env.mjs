#!/usr/bin/env node
// Prints the worker env vars for the agents recorded in claude-lock.json (after ant apply).
import { readFileSync } from "node:fs";

const lock = JSON.parse(readFileSync(new URL("../claude-lock.json", import.meta.url), "utf8"));
const res = (p) => lock.resources?.[p] ?? lock.resources?.[p.replace(/^\.\//, "")];
const fixer = res("./agents/fixer/agent.md");
const verifier = res("./agents/verifier/agent.md");
const env = res("./agents/environments/fix-env.yaml");
if (!fixer || !verifier || !env) {
  console.error(
    "claude-lock.json does not list all three resources; run scripts/agents-apply.sh --yes first",
  );
  process.exit(1);
}
console.log(`FIXER_AGENT_ID=${fixer.id}`);
console.log(`FIXER_AGENT_VERSION=${fixer.version ?? "<set the version shown by ant apply>"}`);
console.log(`VERIFIER_AGENT_ID=${verifier.id}`);
console.log(`VERIFIER_AGENT_VERSION=${verifier.version ?? "<set the version shown by ant apply>"}`);
console.log(`FIX_ENVIRONMENT_ID=${env.id}`);
