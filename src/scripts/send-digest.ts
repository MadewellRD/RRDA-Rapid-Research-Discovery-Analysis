/**
 * send-digest.ts: sends the daily digest now, outside its schedule.
 *
 * Run: npm run alerts:digest   (or, compiled: node dist/scripts/send-digest.js)
 */
import logger from '../logger.js';
import dotenv from 'dotenv';
dotenv.config();

import { AlertOrchestrator } from '../notifiers/AlertOrchestrator.js';
import { closePool } from '../database/pool.js';

async function main(): Promise<void> {
  try {
    await new AlertOrchestrator().sendDailyDigest();
  } finally {
    await closePool();
  }
}

main().catch((err) => {
  logger.error(`Fatal: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
