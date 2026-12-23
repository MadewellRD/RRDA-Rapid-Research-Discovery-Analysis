import { describe, it, expect } from 'vitest';
import { isSchedulerEnabled } from '../scheduler/enabled.js';

describe('isSchedulerEnabled', () => {
  it('defaults to enabled when unset or empty', () => {
    expect(isSchedulerEnabled({})).toBe(true);
    expect(isSchedulerEnabled({ ENABLE_SCHEDULER: '' })).toBe(true);
  });

  it('is enabled for true-ish values', () => {
    expect(isSchedulerEnabled({ ENABLE_SCHEDULER: 'true' })).toBe(true);
    expect(isSchedulerEnabled({ ENABLE_SCHEDULER: '1' })).toBe(true);
  });

  it.each(['false', 'FALSE', ' 0 ', 'no', 'off'])('is disabled for %j', (v) => {
    expect(isSchedulerEnabled({ ENABLE_SCHEDULER: v })).toBe(false);
  });
});
