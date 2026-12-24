import logger from '../logger.js';
/**
 * CLI runner for configured scanners.
 *
 * UPG-03 (audit UA-03): scanners are built from their scanner_configs rows,
 * so a CLI run uses exactly the configuration the scheduler uses.
 *
 * Usage:
 *   npx tsx src/scanners/run.ts <scannerId>   e.g. github, hackernews, reddit, arxiv, or any operator-defined id
 *   npx tsx src/scanners/run.ts hn            alias for hackernews
 *   npx tsx src/scanners/run.ts all           every enabled scanner
 */

import dotenv from 'dotenv';
dotenv.config();

import { RDACore } from '../core/RDACore.js';
import { closePool, getPool } from '../database/pool.js';
import { Discovery } from '../types/index.js';
import { createScanner } from './ScannerFactory.js';
import { filterRelevant } from '../core/domainFilter.js';
import { recordFilterDrops } from '../core/filterDrops.js';
import { ScannerConfigStore } from './ScannerConfigStore.js';

const ALIASES: Record<string, string> = { hn: 'hackernews' };

const arg = process.argv[2]?.toLowerCase();

if (!arg) {
  logger.error('Usage: npx tsx src/scanners/run.ts <scannerId|all>');
  process.exit(1);
}

async function run() {
  const store = new ScannerConfigStore();
  const configs = await store.list();
  const wanted = arg === 'all' ? configs.filter((c) => c.enabled) : configs.filter((c) => c.scannerId === (ALIASES[arg] ?? arg));

  if (wanted.length === 0) {
    logger.error(`No configured scanner matches "${arg}". Configured: ${configs.map((c) => c.scannerId).join(', ') || '(none)'}`);
    await closePool();
    process.exit(1);
  }

  const core = new RDACore();
  const discoveries: Discovery[] = [];

  for (const config of wanted) {
    logger.info(`Running scanner [${config.scannerId}] (${config.kind})...`);
    const results = await createScanner(config).scan();
    logger.info(`[${config.scannerId}] ${results.length} discoveries`);
    discoveries.push(...results);
  }

  // G-06: same domain filter as the scheduler, applied before any LLM call.
  const { relevant, dropped, filtered } = filterRelevant(discoveries);
  if (filtered > 0) {
    logger.info(`Filtered ${filtered}/${discoveries.length} off-topic discoveries before scoring`);
    await recordFilterDrops(getPool(), 'cli', dropped);
  }
  logger.info(`Assessing ${relevant.length} discoveries...`);

  let stored = 0;
  for (const discovery of relevant) {
    try {
      const assessment = await core.assessIntelligence(discovery);
      const id = await core.storeDiscovery(discovery, assessment);
      logger.info(`   stored #${id} [${assessment.level}] ${discovery.title}`);
      stored++;
    } catch (err) {
      logger.error(`   failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  logger.info(`Done: ${stored}/${relevant.length} stored`);

  await closePool();
}

run().catch(async (err) => {
  logger.error(`Fatal: ${err instanceof Error ? err.message : String(err)}`);
  await closePool();
  process.exit(1);
});
