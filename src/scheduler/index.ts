import dotenv from 'dotenv';
dotenv.config();

import logger from '../logger.js';
import { InnovationScheduler } from './InnovationScheduler.js';
import { isSchedulerEnabled } from './enabled.js';
import { startSettings, exitOnSettingsFailure } from '../config/bootstrap.js';

/**
 * Scheduler process entry point (npm run start:scheduler). The scheduler
 * itself lives in InnovationScheduler.ts so it can be tested with injected
 * dependencies.
 */
async function main() {
  if (!isSchedulerEnabled()) {
    logger.info('ENABLE_SCHEDULER is disabled; scheduler process exiting without scheduling scans.');
    return;
  }

  // Database settings first; a secret that cannot be decrypted stops the process (fail closed).
  await startSettings('scheduler').catch(exitOnSettingsFailure);

  const scheduler = new InnovationScheduler();

  const stop = async () => {
    await scheduler.shutdown();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  try {
    await scheduler.start();
  } catch (err) {
    logger.error(`Scheduler failed to start: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

main().catch((err) => {
  logger.error(`Fatal error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
