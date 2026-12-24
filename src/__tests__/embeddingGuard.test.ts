import { describe, it, expect, beforeEach, vi } from 'vitest';

const state: { length: number } = { length: 1536 };

vi.mock('pg', () => {
  class MockPool {
    query = vi.fn().mockResolvedValue({ rows: [] });
    on = vi.fn();
    end = vi.fn().mockResolvedValue(undefined);
  }
  return { Pool: MockPool };
});

vi.mock('../llm/client.js', () => ({
  createSlotClient: () => ({
    embeddings: { create: async () => ({ data: [{ embedding: new Array(state.length).fill(0.1) }] }) },
    chat: { completions: { create: async () => ({ choices: [{ message: { content: '{}' } }] }) } },
  }),
  getDefaultModel: () => 'm',
  getCreativeModel: () => 'm',
}));

vi.mock('../notifiers/SlackNotifier.js', () => ({ SlackNotifier: class { notifyProposal = vi.fn(); send = vi.fn(); notify = vi.fn(); } }));

describe('embedding dimension guard (G-11 item 3)', () => {
  beforeEach(() => {
    process.env.DATABASE_URL = 'postgres://test:test@localhost:5432/test';
  });

  async function embed(length: number): Promise<number[] | null> {
    state.length = length;
    const { InnovationAgent } = await import('../agents/InnovationAgent.js');
    const agent = new InnovationAgent() as unknown as { embedText(text: string): Promise<number[] | null> };
    return agent.embedText('a concept');
  }

  it('keeps a 1536 dimension vector', async () => {
    expect(await embed(1536)).toHaveLength(1536);
  });

  it('returns null for any other size so the agent uses the string comparison, not a database error', async () => {
    expect(await embed(768)).toBeNull();
    expect(await embed(3072)).toBeNull();
  });
});
