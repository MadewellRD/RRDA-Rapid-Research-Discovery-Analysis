/**
 * Secret references for scanner configs (UPG-06).
 *
 * Scanner configs are stored as JSONB and returned by GET /api/v1/scanners/:id,
 * so auth material must not be stored literally. A header value (or any
 * string resolved through this helper) may be written as `${env:NAME}`; the
 * reference is stored, the value is read from process.env at request time.
 * Literal values remain accepted for non-secret headers.
 */

const REF_PATTERN = /\$\{env:([A-Z_][A-Z0-9_]*)\}/g;

export function findSecretRefs(value: string): string[] {
  return Array.from(value.matchAll(REF_PATTERN), (m) => m[1]);
}

export function missingSecretRefs(values: Iterable<string>): string[] {
  const missing = new Set<string>();
  for (const v of values) {
    for (const name of findSecretRefs(v)) {
      if (process.env[name] === undefined) missing.add(name);
    }
  }
  return [...missing];
}

export function resolveSecretRefs(value: string): string {
  return value.replace(REF_PATTERN, (_whole, name: string) => {
    const resolved = process.env[name];
    if (resolved === undefined) throw new Error(`Environment variable ${name} referenced by scanner config is not set`);
    return resolved;
  });
}
