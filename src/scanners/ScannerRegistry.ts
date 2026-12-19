import { EventEmitter } from 'events';
import logger from '../logger.js';
import { createScanner } from './ScannerFactory.js';
import { ScannerConfigRecord, ScannerPlugin } from './ScannerPlugin.js';

/** Where the registry reads scanner configuration from (UPG-02: scanner_configs). */
export interface ScannerConfigSource {
  list(): Promise<ScannerConfigRecord[]>;
}

export interface RegistrySyncResult {
  added: string[];
  updated: string[];
  removed: string[];
  invalid: string[];
}

/**
 * Events emitted by sync():
 *   'added'   (scanner: ScannerPlugin)
 *   'updated' (scanner: ScannerPlugin, previous: ScannerPlugin)
 *   'removed' (id: string, previous: ScannerPlugin)
 *   'invalid' (record: ScannerConfigRecord, error: Error)
 */
export type ScannerRegistryEvent = 'added' | 'updated' | 'removed' | 'invalid';

export const DEFAULT_SCANNER_CONFIG_POLL_MS = 30_000;

/** Stable fingerprint of every config field that affects a scanner instance. */
function fingerprint(record: ScannerConfigRecord): string {
  return JSON.stringify([record.kind, record.displayName, record.enabled, record.schedule, record.config, record.builtIn]);
}

/**
 * UPG-01: in-process registry of scanner plugin instances, keyed by id.
 * UPG-02: optionally backed by a ScannerConfigSource. sync() reconciles the
 * registry against the source and emits added/updated/removed events;
 * watch() polls the source on an interval so config changes reach a running
 * process without a restart.
 *
 * The registry is the single lookup the scheduler and API use; nothing else
 * holds scanner instances. register() replaces an existing instance with the
 * same id (a config update is a re-register), so callers never need an
 * unregister/register pair to apply new config.
 */
export class ScannerRegistry extends EventEmitter {
  private readonly scanners = new Map<string, ScannerPlugin>();
  private readonly fingerprints = new Map<string, string>();
  private watchTimer: NodeJS.Timeout | null = null;
  private syncing: Promise<RegistrySyncResult> | null = null;

  constructor(private readonly source?: ScannerConfigSource) {
    super();
  }

  register(scanner: ScannerPlugin): void {
    if (!scanner.id) {
      throw new Error('ScannerRegistry.register: scanner id is required');
    }
    this.scanners.set(scanner.id, scanner);
  }

  /** Returns true when a scanner with that id was registered. */
  unregister(id: string): boolean {
    this.fingerprints.delete(id);
    return this.scanners.delete(id);
  }

  get(id: string): ScannerPlugin | undefined {
    return this.scanners.get(id);
  }

  has(id: string): boolean {
    return this.scanners.has(id);
  }

  /** All registered scanners, ordered by id for stable output. */
  list(): ScannerPlugin[] {
    return [...this.scanners.values()].sort((a, b) => a.id.localeCompare(b.id));
  }

  listEnabled(): ScannerPlugin[] {
    return this.list().filter((s) => s.enabled);
  }

  get size(): number {
    return this.scanners.size;
  }

  /**
   * Reconciles the registry with the config source. A record that fails its
   * kind's schema (only possible for rows written outside the API) is
   * unregistered and reported as 'invalid' rather than left running on stale
   * config. Concurrent calls share one in-flight sync.
   */
  async sync(): Promise<RegistrySyncResult> {
    if (!this.source) {
      throw new Error('ScannerRegistry.sync: no config source configured');
    }
    if (this.syncing) return this.syncing;
    this.syncing = this.doSync(this.source).finally(() => {
      this.syncing = null;
    });
    return this.syncing;
  }

  private async doSync(source: ScannerConfigSource): Promise<RegistrySyncResult> {
    const records = await source.list();
    const result: RegistrySyncResult = { added: [], updated: [], removed: [], invalid: [] };
    const seen = new Set<string>();

    for (const record of records) {
      seen.add(record.scannerId);
      const print = fingerprint(record);
      if (this.fingerprints.get(record.scannerId) === print && this.scanners.has(record.scannerId)) continue;

      const previous = this.scanners.get(record.scannerId);
      let scanner: ScannerPlugin;
      try {
        scanner = createScanner(record);
      } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error));
        logger.error(`[REGISTRY] scanner "${record.scannerId}" has invalid config: ${err.message}`);
        if (previous) this.unregister(record.scannerId);
        result.invalid.push(record.scannerId);
        this.emit('invalid', record, err);
        continue;
      }

      this.register(scanner);
      this.fingerprints.set(record.scannerId, print);
      if (previous) {
        result.updated.push(scanner.id);
        this.emit('updated', scanner, previous);
      } else {
        result.added.push(scanner.id);
        this.emit('added', scanner);
      }
    }

    for (const id of [...this.scanners.keys()]) {
      if (seen.has(id)) continue;
      const previous = this.scanners.get(id) as ScannerPlugin;
      this.unregister(id);
      result.removed.push(id);
      this.emit('removed', id, previous);
    }

    return result;
  }

  /**
   * Polls the source every intervalMs and applies changes via sync(). A
   * failed poll (e.g. database briefly unavailable) is logged and retried on
   * the next tick; the registry keeps its last good state meanwhile.
   */
  watch(intervalMs: number = DEFAULT_SCANNER_CONFIG_POLL_MS): void {
    if (!this.source) {
      throw new Error('ScannerRegistry.watch: no config source configured');
    }
    if (!Number.isInteger(intervalMs) || intervalMs < 1000) {
      throw new Error(`ScannerRegistry.watch: intervalMs must be an integer >= 1000, got ${intervalMs}`);
    }
    this.stopWatching();
    this.watchTimer = setInterval(() => {
      this.sync().catch((error) => {
        logger.error(`[REGISTRY] config poll failed: ${error instanceof Error ? error.message : String(error)}`);
      });
    }, intervalMs);
    this.watchTimer.unref();
  }

  stopWatching(): void {
    if (this.watchTimer) {
      clearInterval(this.watchTimer);
      this.watchTimer = null;
    }
  }

  get watching(): boolean {
    return this.watchTimer !== null;
  }
}
