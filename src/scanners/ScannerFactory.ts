import { z } from 'zod';
import { SCANNER_KINDS } from './kinds.js';
import { ScannerConfigRecord, ScannerPlugin, ScannerType } from './ScannerPlugin.js';

/**
 * UPG-01: maps a scanner kind (scanner_configs.scanner_type) to the class that
 * implements it. Kinds are registered in kinds.ts; each scanner module exports
 * its own `definition`.
 */
export interface ScannerKindDefinition {
  kind: string;
  type: ScannerType;
  displayName: string;
  /** Built-in kinds ship with RRDA; their seeded rows can be disabled but not deleted. */
  builtIn: boolean;
  configSchema: z.ZodType<Record<string, unknown>>;
  create(record: ScannerConfigRecord): ScannerPlugin;
  /** Masks secret values for API responses. Identity when absent. */
  redactConfig?(config: Record<string, unknown>): Record<string, unknown>;
}

export class UnknownScannerKindError extends Error {
  constructor(kind: string) {
    super(`Unknown scanner kind "${kind}". Known kinds: ${listKinds().map((k) => k.kind).join(', ')}`);
    this.name = 'UnknownScannerKindError';
  }
}

export class InvalidScannerConfigError extends Error {
  constructor(
    readonly scannerId: string,
    readonly issues: z.core.$ZodIssue[]
  ) {
    super(`Invalid config for scanner "${scannerId}": ${z.prettifyError(new z.ZodError(issues))}`);
    this.name = 'InvalidScannerConfigError';
  }
}

function kindMap(): Map<string, ScannerKindDefinition> {
  const map = new Map<string, ScannerKindDefinition>();
  for (const def of SCANNER_KINDS) {
    if (map.has(def.kind)) {
      throw new Error(`Duplicate scanner kind registration: ${def.kind}`);
    }
    map.set(def.kind, def);
  }
  return map;
}

export function getKind(kind: string): ScannerKindDefinition | undefined {
  return kindMap().get(kind);
}

export function listKinds(): ScannerKindDefinition[] {
  return [...kindMap().values()];
}

/**
 * Builds a plugin from a record. The config is parsed against the kind's
 * schema first so a bad row fails loudly here rather than mid-scan.
 */
export function createScanner(record: ScannerConfigRecord): ScannerPlugin {
  const def = getKind(record.kind);
  if (!def) throw new UnknownScannerKindError(record.kind);
  const parsed = def.configSchema.safeParse(record.config);
  if (!parsed.success) throw new InvalidScannerConfigError(record.scannerId, parsed.error.issues);
  return def.create({ ...record, config: parsed.data });
}
