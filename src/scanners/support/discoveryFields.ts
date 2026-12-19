import { createHash } from 'node:crypto';

/** discoveries.source is VARCHAR(50); discoveries.source_id is VARCHAR(255). */
export const SOURCE_MAX = 50;
export const SOURCE_ID_MAX = 255;
export const DESCRIPTION_MAX = 1000;
export const SOURCE_LABEL_PATTERN = /^[a-z0-9][a-z0-9_:.-]{0,49}$/;

/**
 * Derives the discoveries.source value for a configured scanner instance:
 * `${prefix}:${scannerId}`, or, when that exceeds 50 chars, a stable
 * truncation suffixed with an 8-hex digest of the full value so two long ids
 * never collide on the (source, url) unique key.
 */
export function deriveSource(prefix: string, scannerId: string): string {
  const full = `${prefix}:${scannerId}`;
  if (full.length <= SOURCE_MAX) return full;
  const digest = createHash('sha256').update(full).digest('hex').slice(0, 8);
  return `${full.slice(0, SOURCE_MAX - 9)}-${digest}`;
}

export function truncate(value: string, max: number): string {
  return value.length <= max ? value : value.slice(0, max);
}

/** Collapses whitespace and strips markup from feed/API text fields. */
export function toPlainText(value: string): string {
  return value
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, d: string) => safeCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, h: string) => safeCodePoint(parseInt(h, 16)))
    .replace(/\s+/g, ' ')
    .trim();
}

function safeCodePoint(cp: number): string {
  return Number.isInteger(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
}

/** Resolves a possibly-relative link against a base; returns null unless http(s). */
export function resolveHttpUrl(value: string, base: string): string | null {
  try {
    const url = new URL(value.trim(), base);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Parses a date leniently; returns an ISO string or null for malformed input. */
export function parseLooseDate(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'number') {
    // Heuristic: seconds vs milliseconds since epoch
    const ms = value < 1e12 ? value * 1000 : value;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  let d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) {
    // Common RSS defects: named zones Date() rejects, missing comma after weekday
    const repaired = trimmed
      .replace(/\b(UT|Z)\b$/, 'GMT')
      .replace(/\b([A-Z]{3,4})$/, (zone) => (zone in ZONE_OFFSETS ? ZONE_OFFSETS[zone] : zone))
      .replace(/^([A-Za-z]{3})\s+(\d)/, '$1, $2');
    d = new Date(repaired);
  }
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

const ZONE_OFFSETS: Record<string, string> = {
  EST: '-0500', EDT: '-0400', CST: '-0600', CDT: '-0500',
  MST: '-0700', MDT: '-0600', PST: '-0800', PDT: '-0700',
  BST: '+0100', CET: '+0100', CEST: '+0200', IST: '+0530', JST: '+0900', AEST: '+1000',
};
