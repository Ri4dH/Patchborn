#!/usr/bin/env node
// Brand values live only in packages/shared/src/brand.ts (CLAUDE.md). This check fails
// when a brand literal (domain, token prefixes, env prefix) appears in any other tracked
// source file. Docs, Markdown and .env.example are exempt: they document the values.
// A line can opt out with the marker `brand-check: allow` (use sparingly, explain why).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const PATTERN = /patchborn\.io|pb_(?:live|test)_|PATCHBORN_[A-Z]/;
const SOURCE_EXT = /\.(?:[cm]?[jt]sx?|json|ya?ml|sh|sql|toml)$/;
const EXEMPT = [
  /^packages\/shared\/src\/brand\.ts$/,
  /^packages\/shared\/test\/brand\.test\.ts$/,
  /^docs\//,
  /\.md$/,
  /^\.env\.example$/,
  /^pnpm-lock\.yaml$/,
  /^scripts\/check-brand\.mjs$/,
];

const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
  encoding: "utf8",
})
  .split("\n")
  .filter((f) => f && SOURCE_EXT.test(f) && !EXEMPT.some((re) => re.test(f)));

const hits = [];
for (const file of files) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    continue; // deleted in the working tree
  }
  text.split("\n").forEach((line, i) => {
    if (PATTERN.test(line) && !line.includes("brand-check: allow")) {
      hits.push(`${file}:${i + 1}: ${line.trim()}`);
    }
  });
}

if (hits.length > 0) {
  console.error("Brand literals outside packages/shared/src/brand.ts:");
  for (const h of hits) console.error(`  ${h}`);
  console.error("Import BRAND / ENV_VARS from @patchborn/shared instead.");
  process.exit(1);
}
console.log(`brand check: ${files.length} files clean`);
