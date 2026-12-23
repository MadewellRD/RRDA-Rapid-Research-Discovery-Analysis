import { describe, it, expect } from 'vitest';
import { randomBytes } from 'node:crypto';
import { SecretBox, SecretBoxError } from '../config/secretBox.js';

const keyA = randomBytes(32);
const keyB = randomBytes(32);
const box = (version = 1, keys: Array<[number, Buffer]> = [[version, keyA]]) => new SecretBox(new Map(keys), version);

describe('SecretBox (AES-256-GCM, HKDF-SHA256 subkeys)', () => {
  it('round-trips a secret and records the scheme and key version with it', () => {
    const sealed = box(3).seal('OPENAI_API_KEY', 'sk-test-123');
    expect(sealed).toMatchObject({ v: 1, kv: 3 });
    expect(JSON.stringify(sealed)).not.toContain('sk-test-123');
    expect(box(3).open('OPENAI_API_KEY', sealed)).toBe('sk-test-123');
  });

  it('never repeats a salt, nonce or ciphertext for the same secret', () => {
    const b = box();
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const s = b.seal('GITHUB_TOKEN_1', 'same-value');
      for (const part of [s.salt, s.nonce, s.ct]) {
        expect(seen.has(part)).toBe(false);
        seen.add(part);
      }
    }
  });

  it('binds the ciphertext to its setting name: a row moved to another key fails authentication', () => {
    const sealed = box().seal('SMTP_PASSWORD', 'hunter2');
    expect(() => box().open('SLACK_WEBHOOK_URL', sealed)).toThrowError(SecretBoxError);
    expect(() => box().open('SLACK_WEBHOOK_URL', sealed)).toThrow(/authentication/);
  });

  it('binds the ciphertext to its key version: relabelling kv fails authentication', () => {
    const sealed = box(1, [[1, keyA], [2, keyA]]).seal('SMTP_PASSWORD', 'hunter2');
    expect(() => box(1, [[1, keyA], [2, keyA]]).open('SMTP_PASSWORD', { ...sealed, kv: 2 })).toThrow(/authentication/);
  });

  it('rejects a tampered ciphertext, tag, salt or nonce', () => {
    const b = box();
    const sealed = b.seal('OPENAI_API_KEY', 'sk-test-123');
    const flip = (value: string) => Buffer.from(Buffer.from(value, 'base64').map((byte, i) => (i === 0 ? byte ^ 1 : byte))).toString('base64');
    for (const field of ['ct', 'tag', 'salt', 'nonce'] as const) {
      expect(() => b.open('OPENAI_API_KEY', { ...sealed, [field]: flip(sealed[field]) })).toThrow(/authentication/);
    }
  });

  it('fails with the wrong master key rather than returning garbage', () => {
    const sealed = box().seal('OPENAI_API_KEY', 'sk-test-123');
    expect(() => new SecretBox(new Map([[1, keyB]]), 1).open('OPENAI_API_KEY', sealed)).toThrow(/authentication/);
  });

  it('reads old versions through the keyring and seals new values under the active version', () => {
    const old = box(1).seal('OPENAI_API_KEY', 'sk-old');
    const rotated = new SecretBox(new Map([[1, keyA], [2, keyB]]), 2);
    expect(rotated.open('OPENAI_API_KEY', old)).toBe('sk-old');
    expect(rotated.seal('OPENAI_API_KEY', 'sk-new').kv).toBe(2);
    expect(() => box(2, [[2, keyB]]).open('OPENAI_API_KEY', old)).toThrow(/no master key configured for version 1/);
  });

  it('rejects an unsupported scheme version', () => {
    const sealed = box().seal('OPENAI_API_KEY', 'x');
    expect(() => box().open('OPENAI_API_KEY', { ...sealed, v: 2 })).toThrow(/unsupported scheme/);
  });

  it('builds a keyring from the environment, accepting base64 or hex, and returns null with no key', () => {
    expect(SecretBox.fromEnv({})).toBeNull();
    expect(SecretBox.fromEnv({ SETTINGS_MASTER_KEY: '  ' })).toBeNull();
    const fromBase64 = SecretBox.fromEnv({ SETTINGS_MASTER_KEY: keyA.toString('base64') })!;
    const fromHex = SecretBox.fromEnv({ SETTINGS_MASTER_KEY: keyA.toString('hex') })!;
    expect(fromHex.open('A', fromBase64.seal('A', 'v'))).toBe('v');
    const ring = SecretBox.fromEnv({
      SETTINGS_MASTER_KEY: keyB.toString('base64'),
      SETTINGS_MASTER_KEY_VERSION: '2',
      SETTINGS_MASTER_KEY_V1: keyA.toString('base64'),
    })!;
    expect(ring.activeVersion).toBe(2);
    expect(ring.open('A', box(1).seal('A', 'old'))).toBe('old');
  });

  it('refuses a key that is not 32 bytes, without echoing it', () => {
    const bad = 'short-key-value';
    try {
      SecretBox.fromEnv({ SETTINGS_MASTER_KEY: bad });
      throw new Error('expected failure');
    } catch (error) {
      expect(error).toBeInstanceOf(SecretBoxError);
      expect((error as Error).message).toMatch(/32 random bytes/);
      expect((error as Error).message).not.toContain(bad);
    }
    expect(() => SecretBox.fromEnv({ SETTINGS_MASTER_KEY: keyA.toString('base64'), SETTINGS_MASTER_KEY_VERSION: '0' })).toThrow(/positive integer/);
  });
});
