import logger from '../logger.js';
import dotenv from 'dotenv';
dotenv.config();

import { DeepAnalysisPipeline } from '../analyzers/DeepAnalysisPipeline.js';
import { closePool } from '../database/pool.js';

async function main() {
  const pipeline = new DeepAnalysisPipeline();
  const args = process.argv.slice(2);

  if (args[0] === '--id') {
    // Analyze specific discovery
    const id = parseInt(args[1]);
    if (isNaN(id)) {
      logger.error('Usage: --id <discovery_id>');
      process.exit(1);
    }
    const result = await pipeline.analyze(id);
    logger.info(JSON.stringify(result, null, 2));
  } else {
    // Analyze all unprocessed
    const limit = parseInt(args[0]) || 10;
    const results = await pipeline.analyzeUnprocessed(limit);
    logger.info(`\nResults: ${results.filter(r => r.success).length} success, ${results.filter(r => !r.success).length} failed`);
  }

  await closePool();
}

main().catch(err => {
  logger.error('Fatal:', err);
  process.exit(1);
});
