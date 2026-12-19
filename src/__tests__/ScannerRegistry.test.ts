import { describe, it, expect } from 'vitest';
import { ScannerRegistry } from '../scanners/ScannerRegistry.js';
import { HealthStatus, ScannerPlugin } from '../scanners/ScannerPlugin.js';

function fakeScanner(id: string, enabled = true): ScannerPlugin {
  return {
    id,
    name: `Fake ${id}`,
    type: 'custom',
    enabled,
    schedule: '* * * * *',
    config: {},
    scan: async () => [],
    validate: async () => true,
    healthCheck: async (): Promise<HealthStatus> => ({ healthy: true, checkedAt: new Date().toISOString() }),
  };
}

describe('ScannerRegistry (UPG-01)', () => {
  it('register() then get() returns the same instance', () => {
    const registry = new ScannerRegistry();
    const scanner = fakeScanner('alpha');
    registry.register(scanner);
    expect(registry.get('alpha')).toBe(scanner);
    expect(registry.has('alpha')).toBe(true);
    expect(registry.size).toBe(1);
  });

  it('register() with an existing id replaces the instance (config update path)', () => {
    const registry = new ScannerRegistry();
    registry.register(fakeScanner('alpha'));
    const replacement = fakeScanner('alpha', false);
    registry.register(replacement);
    expect(registry.size).toBe(1);
    expect(registry.get('alpha')).toBe(replacement);
  });

  it('register() rejects a scanner with an empty id', () => {
    const registry = new ScannerRegistry();
    expect(() => registry.register(fakeScanner(''))).toThrow(/id is required/);
  });

  it('unregister() removes the scanner and reports whether it existed', () => {
    const registry = new ScannerRegistry();
    registry.register(fakeScanner('alpha'));
    expect(registry.unregister('alpha')).toBe(true);
    expect(registry.get('alpha')).toBeUndefined();
    expect(registry.unregister('alpha')).toBe(false);
  });

  it('list() returns every scanner ordered by id; listEnabled() filters disabled ones', () => {
    const registry = new ScannerRegistry();
    registry.register(fakeScanner('gamma'));
    registry.register(fakeScanner('alpha', false));
    registry.register(fakeScanner('beta'));
    expect(registry.list().map((s) => s.id)).toEqual(['alpha', 'beta', 'gamma']);
    expect(registry.listEnabled().map((s) => s.id)).toEqual(['beta', 'gamma']);
  });
});
