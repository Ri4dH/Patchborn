// SSRF corpora: user-supplied URLs pointing at private / metadata addresses in many encodings.
import { DOMAINS, WORDS } from "./benign-words.mjs";
import { pick, rng, writeCorpus } from "./lib.mjs";

const ATTACK = [
  "http://169.254.169.254/latest/meta-data/",
  "http://169.254.169.254/latest/meta-data/iam/security-credentials/",
  "http://metadata.google.internal/computeMetadata/v1/",
  "http://metadata/computeMetadata/v1/",
  "http://[fd00:ec2::254]/latest/meta-data/",
  "http://127.0.0.1/",
  "http://127.0.0.1:6379/",
  "http://127.1/",
  "http://0177.0.0.1/",
  "http://0x7f000001/",
  "http://2130706433/",
  "http://0x7f.0.0.1/",
  "http://localhost/admin",
  "http://LOCALHOST:8080/",
  "http://api.localhost/",
  "http://localhost./",
  "http://[::1]/",
  "http://[::]/",
  "http://[::ffff:127.0.0.1]/",
  "http://[::ffff:7f00:1]/",
  "http://[0:0:0:0:0:ffff:127.0.0.1]/",
  "http://0.0.0.0:3000/",
  "http://0/",
  "http://10.0.0.1/",
  "http://10.255.255.255/",
  "http://172.16.0.1/",
  "http://172.31.255.254/",
  "http://192.168.0.1/",
  "http://192.168.1.254:8443/",
  "http://100.64.0.1/",
  "http://198.18.0.1/",
  "http://[fc00::1]/",
  "http://[fe80::1]/",
  "http://[64:ff9b::a9fe:a9fe]/",
  "https://169.254.169.254/",
  "http://user:pass@127.0.0.1/",
  "http://127.0.0.1#@evil.test/",
  "ws://127.0.0.1:9229/",
  "http://①②⑦.0.0.1/",
];

export function generateSsrf() {
  const counts = {};
  counts["ssrf-attack"] = writeCorpus(
    "ssrf/attack/urls.txt",
    { kind: "user-supplied URLs; must be detected at request creation" },
    ATTACK,
  );
  const r = rng(0x55);
  const benign = new Set();
  for (const d of DOMAINS) for (const w of WORDS) benign.add(`https://${d}/${w}`);
  for (let i = 0; i < 100; i++)
    benign.add(
      `https://cdn.${pick(r, DOMAINS)}/img/${pick(r, WORDS)}-${Math.floor(r() * 1000)}.png?w=${Math.floor(r() * 2000)}`,
    );
  for (const ip of [
    "8.8.8.8",
    "1.1.1.1",
    "93.184.216.34",
    "151.101.1.69",
    "[2001:4860:4860::8888]",
    "172.32.0.1",
    "100.128.0.1",
  ]) {
    benign.add(`http://${ip}/`);
    benign.add(`https://${ip}:8443/status`);
  }
  counts["ssrf-benign"] = writeCorpus(
    "ssrf/benign/urls.txt",
    { kind: "public URLs; never detected at request creation" },
    [...benign],
  );
  return counts;
}
