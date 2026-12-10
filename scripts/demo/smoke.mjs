#!/usr/bin/env node
// Demo smoke test (CI and fresh-clone checks): after `pnpm demo:attack`, signs in to the
// dashboard as the demo user and waits until every attacked route has an incident with an
// active virtual patch and a verified, recorded fix.
//   DASHBOARD=http://localhost:3000 node scripts/demo/smoke.mjs
const base = process.env.DASHBOARD ?? "http://localhost:3000";
const expected = Number(process.env.EXPECT_INCIDENTS ?? 5);
const timeoutMs = Number(process.env.SMOKE_TIMEOUT_MS ?? 180_000);
const email = process.env.DEMO_EMAIL;
const password = process.env.DEMO_PASSWORD;

const { DEMO_LOGIN } = await import("../../packages/shared/dist/index.js").catch(() => ({
  DEMO_LOGIN: null,
}));
const login = { email: email ?? DEMO_LOGIN?.email, password: password ?? DEMO_LOGIN?.password };
if (!login.email) throw new Error("set DEMO_EMAIL/DEMO_PASSWORD or build packages/shared");

const res = await fetch(`${base}/api/auth/sign-in/email`, {
  method: "POST",
  headers: { "content-type": "application/json", origin: base },
  body: JSON.stringify(login),
});
if (!res.ok) throw new Error(`demo sign-in failed: HTTP ${res.status}`);
const cookie = res.headers
  .getSetCookie()
  .map((c) => c.split(";")[0])
  .join("; ");
const get = async (path) => {
  const r = await fetch(`${base}${path}`, { headers: { cookie, origin: base } });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.json();
};

const { apps } = await get("/api/apps");
const app = apps.find((a) => a.name === "vulnerable-express");
if (!app) throw new Error("demo app not found");
const deadline = Date.now() + timeoutMs;
let last = "";
for (;;) {
  const { incidents } = await get(`/api/apps/${app.id}/incidents`);
  const details = await Promise.all(incidents.map((i) => get(`/api/incidents/${i.id}`)));
  const done = details.filter(
    (d) =>
      d.virtualPatch?.status === "active" && d.fix?.patch?.stage === "verified" && d.demo === true,
  );
  const line = `${incidents.length} incidents, ${done.length} with virtual patch + verified recorded fix`;
  if (line !== last) console.log(line);
  last = line;
  if (done.length >= expected) break;
  if (Date.now() > deadline) {
    for (const d of details)
      console.log(
        `  ${d.incident.detector} ${d.incident.status} vp=${d.virtualPatch?.status} fix=${d.fix?.patch?.stage}`,
      );
    throw new Error("timed out waiting for the demo loop");
  }
  await new Promise((r) => setTimeout(r, 3000));
}
console.log("✓ demo loop complete: attack → block → incident → virtual patch → verified fix");
