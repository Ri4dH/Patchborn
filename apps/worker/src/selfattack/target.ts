import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

/**
 * The runner sends requests from our infrastructure to a customer-supplied URL, so the
 * target must not resolve to private, loopback, link-local (cloud metadata) or other
 * internal addresses (docs/09). The resolved address is pinned for the whole run.
 */
const blocked = new BlockList();
for (const [net, prefix] of [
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
] as const) {
  blocked.addSubnet(net, prefix, "ipv4");
}
for (const [net, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  blocked.addSubnet(net, prefix, "ipv6");
}

export function isInternalAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 6 && address.toLowerCase().startsWith("::ffff:"))
    return blocked.check(address.slice(7), "ipv4");
  return family === 0 ? true : blocked.check(address, family === 6 ? "ipv6" : "ipv4");
}

export interface ResolvedTarget {
  base: URL;
  /** The address every request connects to (pinned against DNS rebinding). */
  address: string;
  family: 4 | 6;
}

export class UnsafeTargetError extends Error {}

/** Resolves and checks the staging base URL; `allowInternal` only for local development. */
export async function resolveTarget(
  baseUrl: string,
  allowInternal: boolean,
): Promise<ResolvedTarget> {
  const base = new URL(baseUrl);
  if (base.protocol !== "http:" && base.protocol !== "https:")
    throw new UnsafeTargetError("only http(s) targets");
  const host = base.hostname.replace(/^\[|\]$/g, "");
  const literal = isIP(host);
  const addrs = literal ? [{ address: host, family: literal }] : await lookup(host, { all: true });
  if (addrs.length === 0) throw new UnsafeTargetError(`${host} does not resolve`);
  if (!allowInternal) {
    const bad = addrs.find((a) => isInternalAddress(a.address));
    if (bad)
      throw new UnsafeTargetError(`${host} resolves to an internal address (${bad.address})`);
  }
  const first = addrs[0] as { address: string; family: number };
  return { base, address: first.address, family: first.family === 6 ? 6 : 4 };
}
