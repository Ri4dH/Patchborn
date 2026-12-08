#!/usr/bin/env node
// M2.5 AC without publishing: pack @patchborn/node like `npm publish` would, check the
// tarball, install it into a fresh project with plain npm and run the README quickstart
// (ESM --import and CJS -r) in block mode. Needs network access to the npm registry for
// the SDK's two dependencies and express. Usage: pnpm --filter @patchborn/node pack:verify
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ENV_VARS } from "../packages/shared/dist/index.js";

const started = Date.now();
const sdkDir = fileURLToPath(new URL("../packages/sdk-node/", import.meta.url));
const work = mkdtempSync(join(tmpdir(), "pb-pack-"));
const fail = (msg) => {
  console.error(`✗ ${msg}`);
  process.exit(1);
};

execFileSync("pnpm", ["build"], { cwd: sdkDir, stdio: "ignore" });
execFileSync("pnpm", ["pack", "--pack-destination", work], { cwd: sdkDir, stdio: "ignore" });
const tgz = execFileSync("ls", [work], { encoding: "utf8" })
  .trim()
  .split("\n")
  .find((f) => f.endsWith(".tgz"));
if (!tgz) fail("no tarball produced");
const tarball = join(work, tgz);

const files = execFileSync("tar", ["-tzf", tarball], { encoding: "utf8" }).trim().split("\n");
const unexpected = files.filter(
  (f) => !/^package\/(dist\/|README\.md$|LICENSE$|package\.json$)/.test(f),
);
if (unexpected.length) fail(`unexpected files in tarball: ${unexpected.join(", ")}`);
const manifest = JSON.parse(
  execFileSync("tar", ["-xzOf", tarball, "package/package.json"], { encoding: "utf8" }),
);
const deps = Object.keys(manifest.dependencies ?? {}).sort();
if (deps.join() !== "import-in-the-middle,require-in-the-middle")
  fail(`runtime deps must be ritm+iitm, got ${deps}`);
if (JSON.stringify(manifest).includes("workspace:"))
  fail("workspace: protocol leaked into the manifest");
console.log(`✓ tarball ${tgz}: ${files.length} files, deps ${deps.join(", ")}`);

const app = join(work, "app");
execFileSync("mkdir", ["-p", app]);
writeFileSync(
  join(app, "package.json"),
  JSON.stringify({ name: "quickstart", private: true, type: "module" }),
);
execFileSync("npm", ["install", "--no-audit", "--no-fund", "--silent", tarball, "express@5.3.0"], {
  cwd: app,
  stdio: "inherit",
});

const server = `
import { exec } from "node:child_process";
import express from "express";
import { patchborn } from "@patchborn/node";
const app = express();
app.get("/convert", (req, res, next) => exec("echo " + req.query.name, (err, out) => (err ? next(err) : res.send(out))));
app.use(patchborn.expressErrorHandler());
const s = app.listen(0, () => console.log(JSON.stringify({ port: s.address().port })));
`;
writeFileSync(join(app, "server.js"), server);
writeFileSync(
  join(app, "server.cjs"),
  server.replace(/^import (\{[^}]+\}|\w+) from ("[^"]+");$/gm, "const $1 = require($2);"),
);

async function run(args) {
  const child = spawn(process.execPath, args, {
    cwd: app,
    env: { ...process.env, [ENV_VARS.mode]: "block" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const port = await new Promise((resolve, reject) => {
    child.stdout.once("data", (d) => resolve(JSON.parse(String(d)).port));
    child.once("exit", (c) => reject(new Error(`exit ${c}`)));
  });
  const benign = await fetch(`http://127.0.0.1:${port}/convert?name=hello`);
  const attack = await fetch(
    `http://127.0.0.1:${port}/convert?name=${encodeURIComponent("x; id")}`,
  );
  child.kill();
  return { benign: benign.status, attack: attack.status };
}

for (const args of [
  ["--import", "@patchborn/node/register", "server.js"],
  ["-r", "@patchborn/node/register", "server.cjs"],
]) {
  const r = await run(args);
  if (r.benign !== 200 || r.attack !== 403)
    fail(`${args.join(" ")}: benign ${r.benign}, attack ${r.attack}`);
  console.log(`✓ quickstart ${args[0]}: benign 200, attack 403`);
}
const seconds = (Date.now() - started) / 1000;
if (seconds > 300) fail(`took ${seconds}s (> 5 min)`);
console.log(`✓ packed, installed and verified in ${seconds.toFixed(1)}s (${work})`);
