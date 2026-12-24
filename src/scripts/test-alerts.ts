/**
 * test-alerts.ts — ESM-compatible alert system test.
 *
 * Run: npm run alerts:test   (or, compiled: node dist/scripts/test-alerts.js)
 */

import dotenv from 'dotenv';
dotenv.config();

import { AlertOrchestrator } from '../notifiers/AlertOrchestrator.js';
import { closePool } from '../database/pool.js';

async function testAlerts() {
  console.log('🧪 TESTING RDA ALERT SYSTEM\n');
  console.log('='.repeat(60));

  const alerts = new AlertOrchestrator();

  // Test all channels
  await alerts.testAllChannels();

  console.log('\n' + '='.repeat(60));
  console.log('✅ Alert system test complete!');
  console.log('='.repeat(60));

  // Clean up shared pool
  await closePool();
}

testAlerts().catch(console.error);
