import { describe, expect, it } from 'vitest';
import { formatAge, windowLabel } from '../../console/app/time';
import { routeFromHash } from '../../console/app/routes';

const NOW = Date.parse('2026-12-23T12:00:00Z');

describe('formatAge', () => {
  it.each([
    ['2026-12-23T11:59:40Z', 'just now'],
    ['2026-12-23T11:51:00Z', '9 min ago'],
    ['2026-12-23T10:00:00Z', '2 h ago'],
    ['2026-12-20T12:00:00Z', '3 d ago'],
    ['2026-12-23T12:05:00Z', 'just now'],
  ])('%s reads %s', (iso, expected) => {
    expect(formatAge(iso, NOW)).toBe(expected);
  });

  it('says never for no time and unknown for garbage', () => {
    expect(formatAge(null, NOW)).toBe('never');
    expect(formatAge('nonsense', NOW)).toBe('unknown');
  });
});

describe('windowLabel', () => {
  it('names a day as 24 hours', () => {
    expect(windowLabel(1)).toBe('last 24 hours');
    expect(windowLabel(7)).toBe('last 7 days');
  });
});

describe('console routing', () => {
  it('sends a classic hash to the screen that replaced it', () => {
    expect(routeFromHash('#overview')).toBe('briefing');
    expect(routeFromHash('#intelligence')).toBe('search');
    expect(routeFromHash('#reports')).toBe('reports');
    expect(routeFromHash('#proposals')).toBe('proposals');
    expect(routeFromHash('#operations')).toBe('operations');
    expect(routeFromHash('#config')).toBe('settings');
  });

  it('falls back to home for an unknown console path', () => {
    expect(routeFromHash('#/nope')).toBe('briefing');
    expect(routeFromHash('#/discoveries')).toBe('discoveries');
    expect(routeFromHash('')).toBe('briefing');
  });
});
