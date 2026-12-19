import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import logger from '../../logger.js';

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
 * Internal sources (DEC-20261219-010): SCANNER_PRIVATE_HOST_ALLOWLIST is a
 * comma-separated list of exact host:port entries (e.g.
 * `wiki.corp.local:443, 10.0.4.12:8080, [fd00::5]:80`). A URL whose host and
 * effective port match an entry may resolve to private addresses. Link-local
 * addresses (169.254.0.0/16 incl. cloud metadata, fe80::/10) stay blocked even
 * for listed hosts. Every redirect hop is matched on its own, so a listed
 * host cannot redirect into an unlisted internal one.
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

/** Link-local ranges stay blocked even for allowlisted hosts (cloud metadata). */
export function isLinkLocalAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return ipv4ToInt(ip) >>> 16 === ((169 << 8) | 254);
  if (family === 6) {
    const g = expandV6(ip);
    if (g.length !== 8 || g.some((n) => Number.isNaN(n))) return true;
    if ((g[0] & 0xffc0) === 0xfe80) return true;
    const mapped = g.slice(0, 5).every((n) => n === 0) && (g[5] === 0xffff || g[5] === 0);
    return mapped && g[6] === ((169 << 8) | 254);
  }
  return true;
}

const ALLOWLIST_ENV = 'SCANNER_PRIVATE_HOST_ALLOWLIST';

function hostPortKey(url: URL): string {
  const port = url.port || (url.protocol === 'https:' ? '443' : '80');
  return `${url.hostname.toLowerCase()}:${port}`;
}

/**
 * Parses SCANNER_PRIVATE_HOST_ALLOWLIST. Entries must be host:port with an
 * explicit port; malformed entries are logged and ignored (fail closed).
 */
export function privateHostAllowlist(raw: string | undefined = process.env[ALLOWLIST_ENV]): Set<string> {
  const entries = new Set<string>();
  for (const part of (raw ?? '').split(',')) {
    const entry = part.trim();
    if (!entry) continue;
    const m = /^(\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9.-]+):(\d{1,5})$/.exec(entry);
    const port = m ? Number(m[2]) : 0;
    let hostname: string | null = null;
    if (m && port >= 1 && port <= 65535) {
      try {
        hostname = new URL(`http://${m[1]}:1/`).hostname.toLowerCase();
      } catch {
        hostname = null;
      }
    }
    if (!hostname) {
      logger.warn({ entry }, `Ignoring malformed ${ALLOWLIST_ENV} entry (expected exact host:port)`);
      continue;
    }
    entries.add(`${hostname}:${port}`);
  }
  return entries;
}

/** True when the URL's host and effective port are listed in SCANNER_PRIVATE_HOST_ALLOWLIST. */
export function isAllowlistedPrivateHost(url: URL): boolean {
  return privateHostAllowlist().has(hostPortKey(url));
}

const NOT_PERMITTED = `internal sources must be listed in ${ALLOWLIST_ENV} as host:port`;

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
  if (isAllowlistedPrivateHost(url)) {
    if (isIP(host) && isLinkLocalAddress(host)) {
      throw new UnsafeUrlError(`${host} is link-local; blocked even when allowlisted`);
    }
    return url;
  }
  if (host === 'localhost' || host.endsWith('.localhost')) {
    throw new UnsafeUrlError(`${host} is a loopback name; ${NOT_PERMITTED}`);
  }
  if (isIP(host) && isPrivateAddress(host)) {
    throw new UnsafeUrlError(`${host} is a non-public address; ${NOT_PERMITTED}`);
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
  if (isAllowlistedPrivateHost(url)) {
    const linkLocal = addresses.find((a) => isLinkLocalAddress(a));
    if (linkLocal) throw new UnsafeUrlError(`${host} resolves to link-local address ${linkLocal}; blocked even when allowlisted`);
    return url;
  }
  const blocked = addresses.find((a) => isPrivateAddress(a));
  if (blocked) {
    throw new UnsafeUrlError(`${host} resolves to non-public address ${blocked}; ${NOT_PERMITTED}`);
  }
  return url;
}
