import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

const blocked = new BlockList();
for (const [net, prefix] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.168.0.0", 16]] as const) {
  blocked.addSubnet(net, prefix, "ipv4");
}
for (const [net, prefix] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10]] as const) {
  blocked.addSubnet(net, prefix, "ipv6");
}

function isBlocked(address: string, family: number): boolean {
  if (family === 6 && address.toLowerCase().startsWith("::ffff:")) return blocked.check(address.slice(7), "ipv4");
  return blocked.check(address, family === 6 ? "ipv6" : "ipv4");
}

/** Parses `raw` and rejects non-HTTP schemes and hosts that resolve to internal addresses. */
export async function assertPublicHttpUrl(raw: string): Promise<URL> {
  const url = new URL(raw);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("unsupported scheme");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true });
  if (addresses.some((a) => isBlocked(a.address, a.family))) throw new Error("internal address");
  return url;
}
