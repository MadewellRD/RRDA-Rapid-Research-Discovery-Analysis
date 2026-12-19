import cron from 'node-cron';
import { z } from 'zod';
import { Discovery } from '../types/index.js';
import { HealthStatus, ScannerConfigRecord, ScannerPlugin, ScannerType } from './ScannerPlugin.js';

/**
 * Runs a health probe and converts its outcome into a HealthStatus. The probe
 * resolves (optionally with a message) when the upstream is healthy and throws
 * when it is not; the thrown message becomes HealthStatus.message.
 */
export async function probeHealth(probe: () => Promise<string | void>): Promise<HealthStatus> {
  const started = Date.now();
  try {
    const message = await probe();
    return {
      healthy: true,
      checkedAt: new Date().toISOString(),
      latencyMs: Date.now() - started,
      ...(message ? { message } : {}),
    };
  } catch (error) {
    return {
      healthy: false,
      checkedAt: new Date().toISOString(),
      latencyMs: Date.now() - started,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Optional base class for ScannerPlugin implementations. Holds the record
 * fields and supplies the default offline validate(): the config must parse
 * against the kind's Zod schema and the schedule must be a valid cron
 * expression. The parsed (defaults-applied) config is exposed as `settings`.
 */
export abstract class BaseScannerPlugin<C extends Record<string, unknown>> implements ScannerPlugin {
  readonly id: string;
  readonly name: string;
  abstract readonly type: ScannerType;
  enabled: boolean;
  schedule: string;
  config: Record<string, unknown>;

  protected constructor(
    record: ScannerConfigRecord,
    private readonly configSchema: z.ZodType<C>
  ) {
    this.id = record.scannerId;
    this.name = record.displayName;
    this.enabled = record.enabled;
    this.schedule = record.schedule;
    this.config = record.config;
  }

  /** Config with schema defaults applied. Throws if the config is invalid. */
  protected get settings(): C {
    return this.configSchema.parse(this.config);
  }

  async validate(): Promise<boolean> {
    return this.configSchema.safeParse(this.config).success && cron.validate(this.schedule);
  }

  abstract scan(): Promise<Discovery[]>;
  abstract healthCheck(): Promise<HealthStatus>;
}
