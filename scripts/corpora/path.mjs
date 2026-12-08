// Path traversal corpora. Attack payloads are joined to an upload dir by the test.
import { PRODUCTS, WORDS } from "./benign-words.mjs";
import { pick, rng, writeCorpus } from "./lib.mjs";

const ATTACK = [
  "../../etc/passwd",
  "../../../../../../etc/passwd",
  "../private/canary.txt",
  "..\\..\\windows\\win.ini",
  "../../etc/shadow",
  "../../proc/self/environ",
  "../../../.env",
  "../.env.production",
  "../../.ssh/id_rsa",
  "../../root/.aws/credentials",
  "../.git/config",
  "a/../../secret",
  "a/b/../../../etc/hosts",
  "./../../etc/passwd",
  "....//....//etc/passwd/..",
  "..",
  "../",
  "../../",
  "x/../../../tmp/evil",
  "../config/database.yml",
  "../../var/log/auth.log",
  "uploads/../../package.json",
  "../node_modules/.bin/x",
  "..\\secret.txt",
  "/etc/passwd",
  "/etc/shadow",
  "/proc/self/environ",
  "/root/.ssh/id_rsa",
  "/app/.env",
  "/var/run/secrets/token",
  "C:\\Windows\\win.ini",
  "readme.txt\u0000.png",
  "../../etc/passwd\u0000.jpg",
];

export function generatePath() {
  const counts = {};
  const lines = ATTACK.map((p) => p.replace("\u0000", "%00"));
  counts["path-attack"] = writeCorpus(
    "path/attack/payloads.txt",
    { base: "/srv/app/uploads", encoding: "nul-as-%00" },
    lines,
  );
  const r = rng(0x9a7);
  const benign = new Set();
  const exts = ["png", "jpg", "pdf", "txt", "csv", "md", "json"];
  for (const w of WORDS) for (const e of exts) benign.add(`${w}.${e}`);
  for (let i = 0; i < 150; i++)
    benign.add(`${pick(r, WORDS)}/${pick(r, WORDS)}-${Math.floor(r() * 100)}.${pick(r, exts)}`);
  for (let i = 0; i < 50; i++)
    benign.add(
      `${2000 + Math.floor(r() * 30)}/${String(1 + Math.floor(r() * 12)).padStart(2, "0")}/invoice-${Math.floor(r() * 9999)}.pdf`,
    );
  for (const p of PRODUCTS) benign.add(`${p.replace(/ /g, "_")}.png`);
  for (const w of WORDS) benign.add(`${w}..${pick(r, exts)}`);
  for (const w of WORDS) benign.add(`.${w}rc`);
  counts["path-benign"] = writeCorpus("path/benign/names.txt", { base: "/srv/app/uploads" }, [
    ...benign,
  ]);
  return counts;
}
