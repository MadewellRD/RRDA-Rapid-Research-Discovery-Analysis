import { ScannerPlugin } from './ScannerPlugin.js';

/**
 * UPG-01: in-process registry of scanner plugin instances, keyed by id.
 *
 * The registry is the single lookup the scheduler and API use; nothing else
 * holds scanner instances. register() replaces an existing instance with the
 * same id (a config update is a re-register), so callers never need an
 * unregister/register pair to apply new config.
 */
export class ScannerRegistry {
  private readonly scanners = new Map<string, ScannerPlugin>();

  register(scanner: ScannerPlugin): void {
    if (!scanner.id) {
      throw new Error('ScannerRegistry.register: scanner id is required');
    }
    this.scanners.set(scanner.id, scanner);
  }

  /** Returns true when a scanner with that id was registered. */
  unregister(id: string): boolean {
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
}
