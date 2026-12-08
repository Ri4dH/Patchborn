import { isIP } from "node:net";

/** IPv4 dotted string → 32-bit unsigned int, or null. */
export function parseIPv4(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const v = Number(p);
    if (v > 255) return null;
    n = n * 256 + v;
  }
  return n;
}

const V4_RANGES: [string, number][] = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];
const V4 = V4_RANGES.map(([base, bits]) => ({
  base: parseIPv4(base) as number,
  mask: bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0,
}));

function privateV4(n: number): boolean {
  return V4.some((r) => (n & r.mask) >>> 0 === r.base);
}

/** IPv6 string → 8 hextets, or null. Handles `::` and an embedded dotted IPv4 tail. */
export function parseIPv6(input: string): number[] | null {
  let ip = input.toLowerCase();
  const zone = ip.indexOf("%");
  if (zone !== -1) ip = ip.slice(0, zone);
  let tail: number[] = [];
  const lastColon = ip.lastIndexOf(":");
  const maybeV4 = ip.slice(lastColon + 1);
  if (maybeV4.includes(".")) {
    const v4 = parseIPv4(maybeV4);
    if (v4 === null) return null;
    tail = [v4 >>> 16, v4 & 0xffff];
    ip = `${ip.slice(0, lastColon + 1)}0:0`;
  }
  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const parse = (s: string): number[] | null => {
    if (s === "") return [];
    const out: number[] = [];
    for (const h of s.split(":")) {
      if (!/^[0-9a-f]{1,4}$/.test(h)) return null;
      out.push(Number.parseInt(h, 16));
    }
    return out;
  };
  const head = parse(halves[0] as string);
  const rest = halves.length === 2 ? parse(halves[1] as string) : [];
  if (head === null || rest === null) return null;
  const fill = 8 - head.length - rest.length;
  if ((halves.length === 1 && fill !== 0) || fill < 0) return null;
  const words = [...head, ...new Array(fill).fill(0), ...rest];
  if (tail.length === 2) {
    words[6] = tail[0] as number;
    words[7] = tail[1] as number;
  }
  return words;
}

function v4FromWords(hi: number, lo: number): number {
  return ((hi << 16) >>> 0) + lo;
}

/** True for addresses in the private / forbidden ranges of docs/05 §SSRF. */
export function isPrivateIp(ip: string): boolean {
  const family = isIP(ip.replace(/^\[|\]$/g, "").split("%")[0] as string);
  if (family === 4) return privateV4(parseIPv4(ip) as number);
  if (family !== 6) return false;
  const w = parseIPv6(ip.replace(/^\[|\]$/g, ""));
  if (w === null) return false;
  const [a, b, c, d, e, f, g, h] = w as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  if (w.every((x) => x === 0)) return true; // ::
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0 && f === 0 && g === 0 && h === 1)
    return true; // ::1
  if ((a & 0xfe00) === 0xfc00) return true; // fc00::/7
  if ((a & 0xffc0) === 0xfe80) return true; // fe80::/10
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0 && f === 0xffff)
    return privateV4(v4FromWords(g, h)); // ::ffff:0:0/96
  if (a === 0x64 && b === 0xff9b && c === 0 && d === 0 && e === 0 && f === 0)
    return privateV4(v4FromWords(g, h)); // 64:ff9b::/96
  return false;
}

/** Cloud metadata endpoints (critical severity). */
export function isMetadataAddress(hostOrIp: string): boolean {
  const h = hostOrIp.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "169.254.169.254" || h === "metadata.google.internal" || h === "metadata") return true;
  const w = isIP(h) === 6 ? parseIPv6(h) : null;
  if (w === null) return false;
  const words = w.join(":");
  if (words === [0xfd00, 0xec2, 0, 0, 0, 0, 0, 0x254].join(":")) return true;
  // IPv4-mapped / NAT64 form of 169.254.169.254
  const v4 = v4FromWords(w[6] as number, w[7] as number);
  return (w[5] === 0xffff || w[0] === 0x64) && v4 === parseIPv4("169.254.169.254");
}

/** Hostnames that always point at the local machine or metadata service. */
export function isForbiddenName(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, "");
  return (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h === "metadata.google.internal" ||
    h === "metadata"
  );
}
