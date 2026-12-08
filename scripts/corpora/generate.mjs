#!/usr/bin/env node
// Regenerates tests/corpora/** deterministically. Usage: node scripts/corpora/generate.mjs
import { generatePath } from "./path.mjs";
import { generateShell } from "./shell.mjs";
import { generateSql } from "./sql.mjs";
import { generateSsrf } from "./ssrf.mjs";

const counts = { ...generateSql(), ...generateShell(), ...generatePath(), ...generateSsrf() };
for (const [name, n] of Object.entries(counts)) console.log(`${name}: ${n}`);
