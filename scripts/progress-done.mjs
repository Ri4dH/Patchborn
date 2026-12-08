#!/usr/bin/env node
// Dev helper: marks a roadmap task done in docs/progress.md.
// Usage: node scripts/progress-done.mjs <task> "<notes>" <next-task> [current-milestone]
import { readFileSync, writeFileSync } from "node:fs";

const [task, notes = "", next = "", milestone] = process.argv.slice(2);
if (!task) {
  console.error("usage: progress-done.mjs <task> <notes> <next> [milestone]");
  process.exit(1);
}
const file = new URL("../docs/progress.md", import.meta.url);
let text = readFileSync(file, "utf8");
text = text.replace(/- \*\*In progress:\*\* .*/, `- **In progress:** ${next}`);
text = text.replace(/- \*\*Next:\*\* .*/, `- **Next:** after ${next}, see docs/12-roadmap.md`);
if (milestone)
  text = text.replace(/- \*\*Current milestone:\*\* .*/, `- **Current milestone:** ${milestone}`);
const row = `| ${task} | (this commit) | ${notes} |`;
text = text.replace(/(\n## Reports)/, `${row}\n$1`).replace(/\|\n\n\| /, "|\n| ");
writeFileSync(file, text);
