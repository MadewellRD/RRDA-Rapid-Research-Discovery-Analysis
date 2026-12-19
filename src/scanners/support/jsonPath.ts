/**
 * Minimal, eval-free JSONPath subset for operator-supplied field mappings (UPG-06).
 *
 * Supported grammar:
 *   $                 root
 *   .name             child by identifier ([A-Za-z_$][A-Za-z0-9_$-]*)
 *   ['name'] ["name"] child by quoted key (any characters, \\ and \' escapes)
 *   [n]               array index, negative counts from the end
 *   [*] .*            wildcard over array elements or object values
 *
 * Filters, recursive descent (..), slices and script expressions are
 * deliberately unsupported: the expressions come from the admin API, and the
 * full JSONPath grammar has a history of code-execution CVEs in JS libraries.
 */

export type PathSegment =
  | { kind: 'key'; key: string }
  | { kind: 'index'; index: number }
  | { kind: 'wildcard' };

export class JsonPathSyntaxError extends Error {
  constructor(expr: string, detail: string) {
    super(`Invalid JSONPath "${expr}": ${detail}`);
    this.name = 'JsonPathSyntaxError';
  }
}

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$-]*/;
const MAX_LENGTH = 512;

export function parseJsonPath(expr: string): PathSegment[] {
  if (typeof expr !== 'string' || expr.length === 0) throw new JsonPathSyntaxError(String(expr), 'empty');
  if (expr.length > MAX_LENGTH) throw new JsonPathSyntaxError(expr.slice(0, 40), `longer than ${MAX_LENGTH} chars`);
  if (expr[0] !== '$') throw new JsonPathSyntaxError(expr, 'must start with $');
  const segments: PathSegment[] = [];
  let i = 1;
  while (i < expr.length) {
    const ch = expr[i];
    if (ch === '.') {
      if (expr[i + 1] === '.') throw new JsonPathSyntaxError(expr, 'recursive descent (..) is not supported');
      if (expr[i + 1] === '*') {
        segments.push({ kind: 'wildcard' });
        i += 2;
        continue;
      }
      const m = IDENT.exec(expr.slice(i + 1));
      if (!m) throw new JsonPathSyntaxError(expr, `expected identifier at position ${i + 1}`);
      segments.push({ kind: 'key', key: m[0] });
      i += 1 + m[0].length;
    } else if (ch === '[') {
      const next = expr[i + 1];
      if (next === '*') {
        if (expr[i + 2] !== ']') throw new JsonPathSyntaxError(expr, `expected ] at position ${i + 2}`);
        segments.push({ kind: 'wildcard' });
        i += 3;
      } else if (next === "'" || next === '"') {
        let j = i + 2;
        let key = '';
        while (j < expr.length && expr[j] !== next) {
          if (expr[j] === '\\' && j + 1 < expr.length) {
            key += expr[j + 1];
            j += 2;
          } else {
            key += expr[j];
            j += 1;
          }
        }
        if (j >= expr.length || expr[j + 1] !== ']') throw new JsonPathSyntaxError(expr, 'unterminated quoted key');
        segments.push({ kind: 'key', key });
        i = j + 2;
      } else {
        const m = /^(-?\d+)\]/.exec(expr.slice(i + 1));
        if (!m) throw new JsonPathSyntaxError(expr, `expected index, quoted key or * at position ${i + 1}`);
        segments.push({ kind: 'index', index: Number(m[1]) });
        i += 1 + m[0].length;
      }
    } else {
      throw new JsonPathSyntaxError(expr, `unexpected "${ch}" at position ${i}`);
    }
  }
  return segments;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Returns every value the path matches (empty when nothing matches). */
export function queryJsonPath(data: unknown, expr: string | PathSegment[]): unknown[] {
  const segments = typeof expr === 'string' ? parseJsonPath(expr) : expr;
  let current: unknown[] = [data];
  for (const seg of segments) {
    const next: unknown[] = [];
    for (const node of current) {
      if (seg.kind === 'key') {
        if (isPlainObject(node) && Object.prototype.hasOwnProperty.call(node, seg.key)) next.push(node[seg.key]);
      } else if (seg.kind === 'index') {
        if (Array.isArray(node)) {
          const idx = seg.index < 0 ? node.length + seg.index : seg.index;
          if (idx >= 0 && idx < node.length) next.push(node[idx]);
        }
      } else if (Array.isArray(node)) {
        next.push(...node);
      } else if (isPlainObject(node)) {
        next.push(...Object.values(node));
      }
    }
    current = next;
  }
  return current;
}

/** First match or undefined. */
export function queryFirst(data: unknown, expr: string | PathSegment[]): unknown {
  const r = queryJsonPath(data, expr);
  return r.length > 0 ? r[0] : undefined;
}

/**
 * Resolves a response path to the item list. A path ending in an array value
 * yields that array's elements; a wildcard path yields its matches.
 */
export function queryItems(data: unknown, expr: string | PathSegment[]): unknown[] {
  const matches = queryJsonPath(data, expr);
  if (matches.length === 1 && Array.isArray(matches[0])) return matches[0];
  return matches;
}
