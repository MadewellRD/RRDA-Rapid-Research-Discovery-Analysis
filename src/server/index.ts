import logger from '../logger.js';
import dotenv from 'dotenv';

dotenv.config();

import { startSettings, exitOnSettingsFailure } from '../config/bootstrap.js';
import { createApp } from './app.js';
import { getPool } from '../database/pool.js';
import { reapOrphanedJobs } from './jobReaper.js';

const port = Number.parseInt(process.env.RDA_API_PORT || '4000', 10);

// Settings load before the app is built: readers must see database values, and
// a secret that cannot be decrypted stops the process here (fail closed).
await startSettings('api').catch(exitOnSettingsFailure);

// G-16: jobs run in this process, so any row still queued or running belongs to
// a process that no longer exists.
await reapOrphanedJobs(getPool());

const app = createApp();

app.listen(port, () => {
  logger.info(`RRDA API listening on http://localhost:${port}`);
});
