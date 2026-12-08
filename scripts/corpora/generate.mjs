#!/usr/bin/env node
// Regenerates tests/corpora/** deterministically. Usage: node scripts/corpora/generate.mjs
import { generateShell } from "./shell.mjs";
import { generateSql } from "./sql.mjs";

const counts = { ...generateSql(), ...generateShell() };
for (const [name, n] of Object.entries(counts)) console.log(`${name}: ${n}`);
