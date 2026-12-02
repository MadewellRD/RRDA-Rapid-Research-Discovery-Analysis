import pino from 'pino';

/**
 * Structured logging singleton (GL-40).
 *
 * LOG_LEVEL controls verbosity: fatal, error, warn, info (default), debug, trace, silent.
 */
const logger: pino.Logger = pino({
  level: process.env.LOG_LEVEL || 'info',
});

export default logger;
