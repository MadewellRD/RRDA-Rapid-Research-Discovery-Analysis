import { describe, it, expect, vi } from 'vitest';
import { filterRelevant, isRelevant } from '../core/domainFilter.js';
import { isRelevant as isRelevantFromScheduler } from '../scheduler/InnovationScheduler.js';

const title = (t: string, description = '') => ({ title: t, description });

describe('domain filter (G-06)', () => {
  it.each([
    'Show HN: an open source agent framework for CI/CD',
    'Building LLMs from scratch in Rust',
    'Why APIs keep breaking: a postmortem',
    'GPT-4 powered code review bot',
    'Kubernetes operators for ML pipelines',
    'A fast CLI for managing Terraform state',
    'Model Context Protocol servers in TypeScript',
    'Postgres 17 adds new vacuum options',
    'Agentic workflows in production',
    'Open source libraries for fine-tuning',
    'Node.js 24 released',
    'AI-native developer platform',
  ])('keeps on-topic text: %s', (text) => {
    expect(isRelevant(title(text))).toBe(true);
  });

  it.each([
    'The mayor said the main street will close for the parade',
    'Climate talks stall as delegates fail to agree on funding',
    'Best banana bread recipe for a rainy afternoon',
    'Ask HN: How do you maintain focus while working remotely?',
    'Interview with a retired astronaut about training',
    'Show HN: I painted every train station in Japan',
    'Her reaction to the news was immediate',
    'The pitcher pulled a hamstring and was waiting for the verdict',
    'A history of the Roman aqueducts',
  ])('drops off-topic text that the old substring match let through or that never matched: %s', (text) => {
    expect(isRelevant(title(text))).toBe(false);
  });

  it('matches on the description, tags and keywords as before', () => {
    expect(isRelevant(title('Weekend project', 'a tiny llm runner'))).toBe(true);
    expect(isRelevant({ title: 'Weekend project', metadata: { tags: ['kubernetes'] } })).toBe(true);
    expect(isRelevant({ title: 'Weekend project', metadata: { keywords: ['devtools'] } })).toBe(true);
    expect(isRelevant({ title: 'Weekend project' })).toBe(false);
  });

  it('is the same function the scheduler uses', () => {
    expect(isRelevantFromScheduler).toBe(isRelevant);
  });

  it('filterRelevant returns the relevant items and how many it dropped', () => {
    const items = [title('Agent framework release'), title('Banana bread'), title('Postgres tips'), title('Holiday photos')];
    const { relevant, filtered } = filterRelevant(items);
    expect(relevant.map((d) => d.title)).toEqual(['Agent framework release', 'Postgres tips']);
    expect(filtered).toBe(2);
  });
});

describe('filterRelevant returns what was dropped (G-06)', () => {
  it('splits relevant from dropped and counts them', async () => {
    const { filterRelevant } = await import('../core/domainFilter.js');
    const items = [{ title: 'An agent framework' }, { title: 'Banana bread' }, { title: 'The mayor said main street' }];
    const result = filterRelevant(items);
    expect(result.relevant.map((i) => i.title)).toEqual(['An agent framework']);
    expect(result.dropped.map((i) => i.title)).toEqual(['Banana bread', 'The mayor said main street']);
    expect(result.filtered).toBe(2);
  });
});

describe('recordFilterDrops (G-06)', () => {
  it('writes one row per distinct source and url, with the scanner and clipped values', async () => {
    const { recordFilterDrops } = await import('../core/filterDrops.js');
    const query = vi.fn().mockResolvedValue({});
    await recordFilterDrops({ query }, 's'.repeat(150), [
      { source: 'x'.repeat(150), url: 'https://a', title: 'one' },
      { source: 'x'.repeat(150), url: 'https://a', title: 'one again' },
      { source: 'x', url: 'https://b' },
    ]);
    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0];
    expect(String(sql)).toContain('INSERT INTO scan_filter_drops');
    expect(params[0][0]).toHaveLength(100);
    expect(params[1]).toEqual(['https://a', 'https://b']);
    expect(params[2]).toEqual(['one again', '']);
    expect(params[3]).toHaveLength(100);
  });

  it('does nothing for no items and never throws when the write fails', async () => {
    const { recordFilterDrops } = await import('../core/filterDrops.js');
    const query = vi.fn().mockRejectedValue(new Error('db down'));
    await recordFilterDrops({ query }, 's', []);
    expect(query).not.toHaveBeenCalled();
    await expect(recordFilterDrops({ query }, 's', [{ source: 'x', url: 'u' }])).resolves.toBeUndefined();
  });
});
