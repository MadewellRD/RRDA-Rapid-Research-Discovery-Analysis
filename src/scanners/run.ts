import logger from '../logger.js';
/**
 * CLI runner for individual scanners.
 *
 * Fix for #11: The old package.json scripts pointed at class files that
 * don't have a main() entrypoint and therefore do nothing when executed.
 *
 * Usage:
 *   npx tsx src/scanners/run.ts github
 *   npx tsx src/scanners/run.ts hn
 *   npx tsx src/scanners/run.ts reddit
 *   npx tsx src/scanners/run.ts arxiv
 *   npx tsx src/scanners/run.ts all
 */

import dotenv from 'dotenv';
dotenv.config();

import { GitHubScanner } from './GitHubScanner.js';
import { HackerNewsScanner } from './HackerNewsScanner.js';
import { RedditScanner } from './RedditScanner.js';
import { ArxivScanner } from './ArxivScanner.js';
import { RDACore } from '../core/RDACore.js';
import { closePool } from '../database/pool.js';

const scanner = process.argv[2]?.toLowerCase();

if (!scanner || !['github', 'hn', 'reddit', 'arxiv', 'all'].includes(scanner)) {
  logger.error('Usage: npx tsx src/scanners/run.ts <github|hn|reddit|arxiv|all>');
  process.exit(1);
}

async function run() {
  const core = new RDACore();
  const discoveries: any[] = [];

  logger.info(`\n🔍 Running ${scanner} scanner...\n`);

  if (scanner === 'github' || scanner === 'all') {
    const gh = new GitHubScanner();
    const results = await gh.scanTrending({
      languages: ['typescript', 'javascript', 'python'],
      since: 'daily',
    });
    logger.info(`✅ GitHub: ${results.length} repos`);
    discoveries.push(...results);
  }

  if (scanner === 'hn' || scanner === 'all') {
    const hn = new HackerNewsScanner();
    const frontPage = await hn.scanFrontPage({ minScore: 50 });
    const showHN = await hn.scanShowHN(30);
    const results = [...frontPage, ...showHN];
    logger.info(`✅ HN: ${results.length} stories`);
    discoveries.push(...results);
  }

  if (scanner === 'reddit' || scanner === 'all') {
    const reddit = new RedditScanner();
    const results = await reddit.scanSubreddits({
      subreddits: ['programming', 'machinelearning'],
      minScore: 100,
    });
    logger.info(`✅ Reddit: ${results.length} posts`);
    discoveries.push(...results);
  }

  if (scanner === 'arxiv' || scanner === 'all') {
    const arxiv = new ArxivScanner();
    const results = await arxiv.scanCategories({
      categories: ['cs.AI', 'cs.LG', 'cs.SE'],
      maxResults: 20,
    });
    logger.info(`✅ ArXiv: ${results.length} papers`);
    discoveries.push(...results);
  }

  // Assess and store
  logger.info(`\n📊 Assessing ${discoveries.length} discoveries...\n`);

  let stored = 0;
  for (const discovery of discoveries) {
    try {
      const assessment = await core.assessIntelligence(discovery);
      const id = await core.storeDiscovery(discovery, assessment);
      logger.info(`   💾 #${id} [${assessment.level}] ${discovery.title}`);
      stored++;
    } catch (err: any) {
      logger.error(`   ⚠️  Failed: ${err.message}`);
    }
  }

  logger.info(`\n✅ Done — ${stored}/${discoveries.length} stored\n`);

  await closePool();
}

run().catch((err) => {
  logger.error('Fatal:', err);
  process.exit(1);
});
