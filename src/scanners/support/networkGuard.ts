import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/**
 * Outbound URL guard for operator-configured scanners (UPG-06, UPG-07).
 *
 * Scanner URLs arrive through the admin API and are fetched by the server,
 * which makes every configurable scanner an SSRF vector. This guard enforces:
 *   - http/https only, no embedded credentials;
 *   - every address the hostname resolves to must be publicly routable
 *     (loopback, RFC 1918, link-local incl. cloud metadata 169.254.169.254,
 *     CGNAT, multicast, reserved, ULA and IPv4-mapped forms are rejected).
 *
 * There is no opt-out: whether operators may scan internal sources is a
 * security posture decision routed separately (DEC-20261219 package).
 *
 * Residual risk: resolution here and the connection made by fetch() are two
 * lookups, so a DNS-rebinding host can still change answers in between.
 * Redirects are re-checked hop by hop in safeFetch().
 */

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeUrlError';
  }
}

export type Resolver = (hostname: string) => Promise<string[]>;

const defaultResolver: Resolver = async (hostname) => {
  const results = await lookup(hostname, { all: true, verbatim: true });
  return results.map((r) => r.address);
};

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, octet) => (acc << 8) + Number(octet), 0) >>> 0;
}

const BLOCKED_V4: Array<[string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

function isBlockedV4(ip: string): boolean {
  const value = ipv4ToInt(ip);
  return BLOCKED_V4.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return (value & mask) === (ipv4ToInt(base) & mask);
  });
}

/** Expands an IPv6 literal to eight 16-bit groups. */
function expandV6(ip: string): number[] {
  let addr = ip.toLowerCase();
  const zone = addr.indexOf('%');
  if (zone !== -1) addr = addr.slice(0, zone);
  // Embedded dotted IPv4 tail (e.g. ::ffff:10.0.0.1)
  const lastColon = addr.lastIndexOf(':');
  const tail = addr.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = ipv4ToInt(tail);
    addr = `${addr.slice(0, lastColon + 1)}${(v4 >>> 16).toString(16)}:${(v4 & 0xffff).toString(16)}`;
  }
  const [head, rest] = addr.split('::');
  const headGroups = head ? head.split(':') : [];
  const restGroups = rest !== undefined && rest !== '' ? rest.split(':') : [];
  const fill = rest !== undefined ? 8 - headGroups.length - restGroups.length : 0;
  const groups = [...headGroups, ...Array(fill).fill('0'), ...restGroups];
  return groups.map((g) => parseInt(g, 16));
}

function isBlockedV6(ip: string): boolean {
  const g = expandV6(ip);
  if (g.length !== 8 || g.some((n) => Number.isNaN(n))) return true;
  const allZeroPrefix = g.slice(0, 5).every((n) => n === 0);
  // ::ffff:a.b.c.d (mapped) and ::a.b.c.d (compatible): judge the IPv4 part
  if (allZeroPrefix && (g[5] === 0xffff || g[5] === 0)) {
    if (g[5] === 0 && g[6] === 0 && (g[7] === 0 || g[7] === 1)) return true; // :: and ::1
    const v4 = `${g[6] >> 8}.${g[6] & 0xff}.${g[7] >> 8}.${g[7] & 0xff}`;
    return isBlockedV4(v4);
  }
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // 2001:db8::/32 documentation
  if (g[0] === 0x0064 && g[1] === 0xff9b) {
    // 64:ff9b::/96 NAT64: judge the embedded IPv4
    return isBlockedV4(`${g[6] >> 8}.${g[6] & 0xff}.${g[7] >> 8}.${g[7] & 0xff}`);
  }
  return false;
}

export function isPrivateAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return isBlockedV4(ip);
  if (family === 6) return isBlockedV6(ip);
  return true;
}

/** Synchronous shape check: protocol and credentials. Throws UnsafeUrlError. */
export function assertUrlShape(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeUrlError(`Invalid URL: ${raw}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new UnsafeUrlError(`Unsupported protocol ${url.protocol} (http and https only)`);
  }
  if (url.username || url.password) {
    throw new UnsafeUrlError('Credentials embedded in the URL are not allowed; use headers');
  }
  return url;
}

/**
 * Offline policy check for validate() (contract C-1: no network): shape, plus
 * rejection of private IP literals and localhost names. Hostnames that only resolve to private
 * addresses are caught at fetch time by assertPublicUrl(). Throws UnsafeUrlError.
 */
export function assertUrlOffline(raw: string): URL {
  const url = assertUrlShape(raw);
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost')) {
    throw new UnsafeUrlError(`${host} is a loopback name; internal sources are not permitted`);
  }
  if (isIP(host) && isPrivateAddress(host)) {
    throw new UnsafeUrlError(`${host} is a non-public address; internal sources are not permitted`);
  }
  return url;
}

/** Full check: shape plus resolved-address policy. Throws UnsafeUrlError. */
export async function assertPublicUrl(raw: string, resolver: Resolver = defaultResolver): Promise<URL> {
  const url = assertUrlShape(raw);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let addresses: string[];
  if (isIP(host)) {
    addresses = [host];
  } else {
    try {
      addresses = await resolver(host);
    } catch (err: any) {
      throw new UnsafeUrlError(`DNS resolution failed for ${host}: ${err?.message ?? err}`);
    }
  }
  if (addresses.length === 0) throw new UnsafeUrlError(`No addresses for ${host}`);
  const blocked = addresses.find((a) => isPrivateAddress(a));
  if (blocked) {
    throw new UnsafeUrlError(
      `${host} resolves to non-public address ${blocked}; internal sources are not permitted`
    );
  }
  return url;
}
