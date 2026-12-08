#!/usr/bin/env node
// Regenerates tests/corpora/** deterministically. Usage: node scripts/corpora/generate.mjs
import { generatePath } from "./path.mjs";
import { generateShell } from "./shell.mjs";
import { generateSql } from "./sql.mjs";

const counts = { ...generateSql(), ...generateShell(), ...generatePath() };
for (const [name, n] of Object.entries(counts)) console.log(`${name}: ${n}`);
