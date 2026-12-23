/**
 * ENABLE_SCHEDULER gate. Defaults to enabled; only an explicit falsey value
 * ("false", "0", "no", "off") disables the scheduler process.
 */
export function isSchedulerEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.ENABLE_SCHEDULER?.trim().toLowerCase();
  if (raw === undefined || raw === '') return true;
  return !['false', '0', 'no', 'off'].includes(raw);
}
