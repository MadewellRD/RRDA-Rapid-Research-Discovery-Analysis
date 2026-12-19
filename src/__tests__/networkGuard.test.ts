import { describe, it, expect, afterEach } from 'vitest';
import {
  assertPublicUrl,
  assertUrlOffline,
  assertUrlShape,
  isLinkLocalAddress,
  isPrivateAddress,
  privateHostAllowlist,
  UnsafeUrlError,
} from '../scanners/support/networkGuard.js';
import { safeFetch, ResponseTooLargeError } from '../scanners/support/safeFetch.js';

const publicResolver = async () => ['93.184.216.34'];

describe('networkGuard (UPG-06/07 SSRF guard)', () => {
  it.each([
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254',
    '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fc00::1', 'fd12:3456::1', 'fe80::1',
    '::ffff:10.0.0.1', '::ffff:7f00:1', '64:ff9b::a00:1', 'ff02::1',
  ])('classifies %s as non-public', (ip) => {
    expect(isPrivateAddress(ip)).toBe(true);
  });

  it.each(['93.184.216.34', '8.8.8.8', '172.32.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8'])('classifies %s as public', (ip) => {
    expect(isPrivateAddress(ip)).toBe(false);
  });

  it('rejects non-http protocols and embedded credentials', () => {
    expect(() => assertUrlShape('file:///etc/passwd')).toThrow(UnsafeUrlError);
    expect(() => assertUrlShape('ftp://example.com/')).toThrow('Unsupported protocol');
    expect(() => assertUrlShape('https://user:pw@example.com/')).toThrow('Credentials');
    expect(() => assertUrlShape('not a url')).toThrow('Invalid URL');
  });

  it('rejects hostnames that resolve to any private address', async () => {
    await expect(assertPublicUrl('https://internal.example/', async () => ['93.184.216.34', '10.0.0.5'])).rejects.toThrow('non-public');
    await expect(assertPublicUrl('http://127.0.0.1:5432/')).rejects.toThrow(UnsafeUrlError);
    await expect(assertPublicUrl('http://[::1]/')).rejects.toThrow(UnsafeUrlError);
  });

  it('accepts public hosts; a blanket opt-out flag does nothing', async () => {
    await expect(assertPublicUrl('https://api.example.com/x', publicResolver)).resolves.toBeInstanceOf(URL);
    process.env.SCANNER_ALLOW_PRIVATE_NETWORKS = 'true';
    try {
      await expect(assertPublicUrl('http://10.0.0.5/feed')).rejects.toThrow('SCANNER_PRIVATE_HOST_ALLOWLIST');
    } finally {
      delete process.env.SCANNER_ALLOW_PRIVATE_NETWORKS;
    }
  });
});

describe('SCANNER_PRIVATE_HOST_ALLOWLIST (DEC-20261219-010)', () => {
  const internal = async () => ['10.0.4.12'];
  afterEach(() => {
    delete process.env.SCANNER_PRIVATE_HOST_ALLOWLIST;
  });

  it('parses exact host:port entries and ignores malformed ones', () => {
    expect([...privateHostAllowlist('wiki.corp.local:443, 10.0.4.12:8080,[fd00::5]:80')]).toEqual([
      'wiki.corp.local:443',
      '10.0.4.12:8080',
      '[fd00::5]:80',
    ]);
    expect(privateHostAllowlist('no-port.local, http://x:1, a:1/path, :80, user@h:1').size).toBe(0);
    expect(privateHostAllowlist(undefined).size).toBe(0);
  });

  it('permits a listed host:port to resolve privately, offline and at fetch time', async () => {
    process.env.SCANNER_PRIVATE_HOST_ALLOWLIST = 'wiki.corp.local:443,10.0.4.12:8080';
    await expect(assertPublicUrl('https://wiki.corp.local/feed', internal)).resolves.toBeInstanceOf(URL);
    expect(() => assertUrlOffline('http://10.0.4.12:8080/api')).not.toThrow();
    await expect(assertPublicUrl('http://10.0.4.12:8080/api')).resolves.toBeInstanceOf(URL);
  });

  it('matches host and effective port exactly', async () => {
    process.env.SCANNER_PRIVATE_HOST_ALLOWLIST = 'wiki.corp.local:443';
    await expect(assertPublicUrl('http://wiki.corp.local/feed', internal)).rejects.toThrow('non-public');
    await expect(assertPublicUrl('https://wiki.corp.local:8443/feed', internal)).rejects.toThrow('non-public');
    await expect(assertPublicUrl('https://other.corp.local/feed', internal)).rejects.toThrow('non-public');
    expect(() => assertUrlOffline('http://10.0.4.12:8080/api')).toThrow(UnsafeUrlError);
  });

  it('keeps link-local and cloud metadata blocked even when listed', async () => {
    process.env.SCANNER_PRIVATE_HOST_ALLOWLIST = '169.254.169.254:80,meta.corp.local:80,[fe80::1]:80';
    expect(() => assertUrlOffline('http://169.254.169.254/latest')).toThrow('link-local');
    expect(() => assertUrlOffline('http://[fe80::1]/x')).toThrow('link-local');
    await expect(assertPublicUrl('http://meta.corp.local/', async () => ['169.254.169.254'])).rejects.toThrow('link-local');
    expect(isLinkLocalAddress('169.254.1.1')).toBe(true);
    expect(isLinkLocalAddress('::ffff:169.254.169.254')).toBe(true);
    expect(isLinkLocalAddress('10.0.0.1')).toBe(false);
  });

  it('blocks a listed host redirecting into an unlisted internal host', async () => {
    process.env.SCANNER_PRIVATE_HOST_ALLOWLIST = 'wiki.corp.local:443';
    const fetchImpl = (async () => new Response(null, { status: 302, headers: { location: 'http://10.9.9.9/admin' } })) as typeof fetch;
    await expect(safeFetch('https://wiki.corp.local/feed', {}, { fetchImpl, resolver: internal })).rejects.toThrow('non-public');
  });
});

describe('safeFetch (UPG-06/07)', () => {
  it('re-checks every redirect hop and blocks a redirect into a private address', async () => {
    const fetchImpl = (async () =>
      new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data' } })) as typeof fetch;
    await expect(safeFetch('https://public.example/', {}, { fetchImpl, resolver: publicResolver })).rejects.toThrow('non-public');
  });

  it('follows a public redirect and returns the final body', async () => {
    const calls: string[] = [];
    const fetchImpl = (async (url: string) => {
      calls.push(url);
      if (calls.length === 1) return new Response(null, { status: 301, headers: { location: '/moved' } });
      return new Response('done', { status: 200 });
    }) as unknown as typeof fetch;
    const res = await safeFetch('https://public.example/start', {}, { fetchImpl, resolver: publicResolver });
    expect(res.body).toBe('done');
    expect(res.url).toBe('https://public.example/moved');
    expect(calls).toEqual(['https://public.example/start', 'https://public.example/moved']);
  });

  it('stops after maxRedirects', async () => {
    const fetchImpl = (async () => new Response(null, { status: 302, headers: { location: '/again' } })) as typeof fetch;
    await expect(safeFetch('https://public.example/', {}, { fetchImpl, resolver: publicResolver, maxRedirects: 2 })).rejects.toThrow(
      'Too many redirects'
    );
  });

  it('aborts bodies larger than maxBytes', async () => {
    const fetchImpl = (async () => new Response('x'.repeat(2048), { status: 200 })) as typeof fetch;
    await expect(safeFetch('https://public.example/', {}, { fetchImpl, resolver: publicResolver, maxBytes: 1024 })).rejects.toThrow(
      ResponseTooLargeError
    );
  });
});
