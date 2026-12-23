import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

/**
 * Encryption for secret settings at rest (DEC-20261223-007).
 *
 * Construction, and why:
 *  - AES-256-GCM, an authenticated cipher. A modified or swapped ciphertext
 *    fails to open; there is no unauthenticated mode to misuse.
 *  - A fresh subkey per sealed value: HKDF-SHA256 (RFC 5869) over the master
 *    key with a random 32-byte salt and the setting name in `info`. The master
 *    key is a random 256-bit value, not a password, so a fast extract-and-expand
 *    KDF is the correct one; a password KDF (scrypt, argon2) would add cost and
 *    no strength. One subkey encrypts one message, so nonce reuse cannot happen
 *    across messages even in principle; the 96-bit nonce is random as well.
 *  - Associated data binds the ciphertext to its setting name, scheme version
 *    and key version, so a row copied onto another setting, or relabelled with
 *    another key version, fails authentication.
 *  - The key version (`kv`) is stored with every value. Old keys stay readable
 *    through SETTINGS_MASTER_KEY_V<n> while a value is re-sealed under the
 *    active key by saving it again, so rotation needs no schema change.
 *
 * The master key is the one value that cannot live in the database it protects.
 * It comes from the environment: SETTINGS_MASTER_KEY (active, 32 bytes as
 * base64 or 64 hex characters), SETTINGS_MASTER_KEY_VERSION (default 1), and
 * optionally SETTINGS_MASTER_KEY_V<n> for retired versions.
 */

export const SEAL_SCHEME = 1;
const KEY_BYTES = 32;
const SALT_BYTES = 32;
const NONCE_BYTES = 12;

export interface SealedSecret {
  /** Scheme version. */
  v: number;
  /** Master key version that sealed this value. */
  kv: number;
  salt: string;
  nonce: string;
  ct: string;
  tag: string;
}

export class SecretBoxError extends Error {
  constructor(
    public readonly code: 'bad_key' | 'unknown_key_version' | 'unsupported_scheme' | 'authentication_failed',
    message: string,
  ) {
    super(message);
  }
}

function parseKey(raw: string, name: string): Buffer {
  const text = raw.trim();
  const bytes = /^[0-9a-fA-F]{64}$/.test(text) ? Buffer.from(text, 'hex') : Buffer.from(text, 'base64');
  if (bytes.length !== KEY_BYTES) {
    throw new SecretBoxError('bad_key', `${name} must be 32 random bytes encoded as base64 or 64 hex characters (generate one with: openssl rand -base64 32)`);
  }
  return bytes;
}

export class SecretBox {
  constructor(
    private readonly keys: ReadonlyMap<number, Buffer>,
    readonly activeVersion: number,
  ) {
    if (!keys.has(activeVersion)) throw new SecretBoxError('unknown_key_version', `no key for active version ${activeVersion}`);
  }

  /** Builds the keyring from the environment, or returns null when no master key is configured. */
  static fromEnv(env: NodeJS.ProcessEnv = process.env): SecretBox | null {
    const active = env.SETTINGS_MASTER_KEY;
    if (!active || active.trim() === '') return null;
    const versionText = env.SETTINGS_MASTER_KEY_VERSION?.trim() || '1';
    if (!/^\d+$/.test(versionText) || Number(versionText) < 1) {
      throw new SecretBoxError('bad_key', 'SETTINGS_MASTER_KEY_VERSION must be a positive integer');
    }
    const activeVersion = Number(versionText);
    const keys = new Map<number, Buffer>([[activeVersion, parseKey(active, 'SETTINGS_MASTER_KEY')]]);
    for (const [name, value] of Object.entries(env)) {
      const match = /^SETTINGS_MASTER_KEY_V(\d+)$/.exec(name);
      if (!match || !value) continue;
      const version = Number(match[1]);
      if (version !== activeVersion) keys.set(version, parseKey(value, name));
    }
    return new SecretBox(keys, activeVersion);
  }

  private aad(settingKey: string, kv: number): Buffer {
    return Buffer.from(`rrda-settings|v${SEAL_SCHEME}|kv${kv}|${settingKey}`, 'utf8');
  }

  private subkey(master: Buffer, salt: Buffer, settingKey: string): Buffer {
    return Buffer.from(hkdfSync('sha256', master, salt, Buffer.from(`rrda-settings/v${SEAL_SCHEME}/${settingKey}`, 'utf8'), KEY_BYTES));
  }

  seal(settingKey: string, plaintext: string): SealedSecret {
    const master = this.keys.get(this.activeVersion)!;
    const salt = randomBytes(SALT_BYTES);
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.subkey(master, salt, settingKey), nonce, { authTagLength: 16 });
    cipher.setAAD(this.aad(settingKey, this.activeVersion));
    const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return {
      v: SEAL_SCHEME,
      kv: this.activeVersion,
      salt: salt.toString('base64'),
      nonce: nonce.toString('base64'),
      ct: ct.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
    };
  }

  open(settingKey: string, sealed: SealedSecret): string {
    if (sealed.v !== SEAL_SCHEME) throw new SecretBoxError('unsupported_scheme', `unsupported scheme version ${sealed.v}`);
    const master = this.keys.get(sealed.kv);
    if (!master) throw new SecretBoxError('unknown_key_version', `no master key configured for version ${sealed.kv}`);
    try {
      const decipher = createDecipheriv(
        'aes-256-gcm',
        this.subkey(master, Buffer.from(sealed.salt, 'base64'), settingKey),
        Buffer.from(sealed.nonce, 'base64'),
        { authTagLength: 16 },
      );
      decipher.setAAD(this.aad(settingKey, sealed.kv));
      decipher.setAuthTag(Buffer.from(sealed.tag, 'base64'));
      return Buffer.concat([decipher.update(Buffer.from(sealed.ct, 'base64')), decipher.final()]).toString('utf8');
    } catch {
      throw new SecretBoxError('authentication_failed', 'ciphertext failed authentication (wrong key, or the value was altered or moved)');
    }
  }
}
