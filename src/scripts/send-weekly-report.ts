/**
 * send-weekly-report.ts: sends the weekly report now, outside its schedule.
 *
 * Run: npm run alerts:weekly   (or, compiled: node dist/scripts/send-weekly-report.js)
 */
import logger from '../logger.js';
import dotenv from 'dotenv';
dotenv.config();

import { AlertOrchestrator } from '../notifiers/AlertOrchestrator.js';
import { closePool } from '../database/pool.js';

async function main(): Promise<void> {
  try {
    await new AlertOrchestrator().sendWeeklyReport();
  } finally {
    await closePool();
  }
}

main().catch((err) => {
  logger.error(`Fatal: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
