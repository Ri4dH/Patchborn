#!/usr/bin/env node
// Records docs/assets/demo-dashboard.gif (Playwright video → ffmpeg two-pass palette).
// Needs a fresh demo with no incidents yet (`docker compose down -v && docker compose up -d
// --build --wait`), Playwright's Chromium (`pnpm exec playwright install chromium`) and ffmpeg.
//   node scripts/demo/record-dashboard.mjs
// Scripted: sign in → incidents list → attacks → incidents appear → open one → evidence and
// virtual patch → proposed fix diff. Idle time (waiting for the worker) is cut out.
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const base = process.env.DASHBOARD ?? "http://localhost:3000";
const root = new URL("../../", import.meta.url).pathname;
const out = join(root, "docs/assets/demo-dashboard.gif");
const videoDir = mkdtempSync(join(tmpdir(), "pb-video-"));
const W = 1280;
const H = 800;

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: W, height: H },
  recordVideo: { dir: videoDir, size: { width: W, height: H } },
});
const page = await context.newPage();
const t0 = Date.now();
const now = () => (Date.now() - t0) / 1000;
/** Kept parts of the video, in seconds: idle waits are cut out. */
const keep = [];
let segStart = 0;
const cut = () => keep.push([segStart, now()]);
const resume = () => {
  segStart = now();
};
const pause = (ms) => page.waitForTimeout(ms);
const caption = (text) =>
  page.evaluate((t) => {
    let el = document.getElementById("pb-caption");
    if (!el) {
      el = document.createElement("div");
      el.id = "pb-caption";
      el.style.cssText =
        "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:99999;background:#0f172a;color:#fff;font:600 20px system-ui,sans-serif;padding:10px 18px;border-radius:10px;box-shadow:0 6px 24px rgba(0,0,0,.25)";
      document.body.appendChild(el);
    }
    el.textContent = t;
  }, text);
const smoothScroll = (y, ms = 1200) =>
  page.evaluate(
    ([target, dur]) =>
      new Promise((done) => {
        const start = window.scrollY;
        const t1 = performance.now();
        const step = (t) => {
          const k = Math.min(1, (t - t1) / dur);
          window.scrollTo(
            0,
            start + (target - start) * (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2),
          );
          if (k < 1) requestAnimationFrame(step);
          else done();
        };
        requestAnimationFrame(step);
      }),
    [y, ms],
  );

// 1. sign in and open the (empty) incident list
await page.goto(`${base}/login`);
await pause(800);
await page.getByRole("button", { name: "Open the demo" }).click();
await page.waitForURL(/\/apps$/);
await page.getByRole("link", { name: /vulnerable-express/ }).click();
await page.waitForURL(/\/apps\/[^/]+$/);
const appUrl = page.url();
await page.goto(`${appUrl}/incidents`);
await caption("No incidents yet. Now attack the example app…");
await pause(1300);
cut();

// 2. attacks (pnpm demo:attack), off camera
const attack = spawn(process.execPath, [join(root, "scripts/demo/attack.ts")], {
  env: { ...process.env, DEMO_PAUSE_MS: "0" },
  stdio: "ignore",
});
await new Promise((r) => attack.on("exit", r));
const appId = appUrl.split("/").pop();
const api = async (p) => (await page.request.get(`${base}${p}`)).json();
for (let i = 0; i < 60; i++) {
  const { incidents } = await api(`/api/apps/${appId}/incidents`);
  if (incidents.length >= 5) break;
  await pause(1000);
}
await page.reload();
resume();
await caption("5 attacks blocked → 5 incidents, each with a virtual patch");
await pause(2600);
cut();

// 3. wait (cut) until the recorded fix for the ORDER BY injection is verified
const { incidents } = await api(`/api/apps/${appId}/incidents`);
const target = incidents.find((i) => i.route?.includes("/users")) ?? incidents[0];
for (let i = 0; i < 120; i++) {
  const d = await api(`/api/incidents/${target.id}`);
  if (d.fix?.patch?.stage === "verified") break;
  await pause(1000);
}
resume();
await caption("Open the SQL injection on /users");
await pause(900);
await page.locator(`a[href="/incidents/${target.id}"]`).first().click();
await page.waitForURL(/\/incidents\//);
await caption("Blocked by the SDK, and a virtual patch now guards this code path");
await pause(2600);
await page.mouse.move(W / 2, H / 2);
const evidence = await page.getByText("Evidence", { exact: true }).first().boundingBox();
if (evidence) await smoothScroll(Math.max(0, evidence.y - 120), 700);
await caption("Evidence: the payload, what it changed, and your stack frame");
await pause(2600);
const fix = await page.getByText("Proposed fix", { exact: true }).first().boundingBox();
if (fix) await smoothScroll((await page.evaluate(() => window.scrollY)) + fix.y - 60, 800);
await caption("Proposed fix: the diff and a replay test (recorded in the demo)");
await pause(3000);
await smoothScroll((await page.evaluate(() => window.scrollY)) + 380, 900);
await pause(2400);
cut();

await context.close();
await browser.close();
const webm = join(
  videoDir,
  readdirSync(videoDir).find((f) => f.endsWith(".webm")),
);

// ffmpeg: keep the scripted segments, 12 fps, 1000 px wide, two-pass palette
const parts = keep.map(
  ([a, b], i) => `[0:v]trim=${a.toFixed(2)}:${b.toFixed(2)},setpts=PTS-STARTPTS[s${i}]`,
);
const chain = `${parts.join(";")};${keep.map((_, i) => `[s${i}]`).join("")}concat=n=${keep.length}:v=1:a=0,fps=12,scale=1000:-1:flags=lanczos`;
const palette = join(videoDir, "palette.png");
execFileSync("ffmpeg", [
  "-y",
  "-loglevel",
  "error",
  "-i",
  webm,
  "-filter_complex",
  `${chain},palettegen=max_colors=48:stats_mode=diff`,
  palette,
]);
execFileSync("ffmpeg", [
  "-y",
  "-loglevel",
  "error",
  "-i",
  webm,
  "-i",
  palette,
  "-filter_complex",
  `${chain}[v];[v][1:v]paletteuse=dither=none:diff_mode=rectangle`,
  out,
]);
const seconds = keep.reduce((n, [a, b]) => n + (b - a), 0);
console.log(`${out}: ${seconds.toFixed(1)} s, ${(statSync(out).size / 1e6).toFixed(2)} MB`);
if (process.env.KEEP_VIDEO) {
  // keep the raw video and the segment list to try other encodings without re-recording
  copyFileSync(webm, process.env.KEEP_VIDEO);
  writeFileSync(`${process.env.KEEP_VIDEO}.json`, JSON.stringify(keep));
}
rmSync(videoDir, { recursive: true, force: true });
