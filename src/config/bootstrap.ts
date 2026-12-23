import logger from '../logger.js';
import { getPool } from '../database/pool.js';
import { loadSettings, refreshLiveSettings, SettingsStartupError } from './settings.js';
import { publishRuntime } from './SettingsService.js';

export const DEFAULT_SETTINGS_REFRESH_MS = 30_000;

/**
 * Loads database settings into this process, publishes what it is running, and
 * keeps `live` settings and the runtime snapshot fresh. Call before anything
 * that reads a setting. Returns a function that stops the refresh timer.
 *
 * Fails closed: a stored secret that cannot be decrypted throws
 * SettingsStartupError, and callers must exit rather than run on another value.
 */
export async function startSettings(processName: string, refreshMs = DEFAULT_SETTINGS_REFRESH_MS): Promise<() => void> {
  const pool = getPool();
  await loadSettings(pool);
  await publishRuntime(pool, processName);
  const timer = setInterval(() => {
    refreshLiveSettings(pool)
      .then(() => publishRuntime(pool, processName))
      .catch((error) => logger.error(`[SETTINGS] refresh failed: ${error instanceof Error ? error.message : String(error)}`));
  }, refreshMs);
  timer.unref();
  return () => clearInterval(timer);
}

/** Logs a startup failure and exits non-zero. A settings failure is never recoverable by continuing. */
export function exitOnSettingsFailure(error: unknown): never {
  const message = error instanceof Error ? error.message : String(error);
  logger.fatal(`[SETTINGS] ${error instanceof SettingsStartupError ? 'refusing to start: ' : 'startup failed: '}${message}`);
  process.exit(1);
}
