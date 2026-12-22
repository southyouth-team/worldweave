import {
  AI_SETTINGS_KEY_ENV,
  decryptApiKey,
  deriveEncryptionKey,
  encryptApiKey,
  maskApiKey,
  resolveEncryptionKey,
} from './ai-settings.crypto';

function createConfig(values: Record<string, string | undefined>) {
  return { get: (key: string) => values[key] } as never;
}

describe('ai-settings crypto', () => {
  it('derives a deterministic 32-byte encryption key from the secret material', () => {
    const first = deriveEncryptionKey('super-secret-material');
    const second = deriveEncryptionKey('super-secret-material');
    const different = deriveEncryptionKey('another-secret-material');
    expect(first).toHaveLength(32);
    expect(first.equals(second)).toBe(true);
    expect(first.equals(different)).toBe(false);
    expect(() => deriveEncryptionKey('   ')).toThrow();
  });

  it('encrypts with AES-256-GCM and a random IV, and decrypts back to plaintext', () => {
    const key = deriveEncryptionKey('unit-test-secret');
    const plaintext = 'sk-test-1234567890abcdef';
    const first = encryptApiKey(plaintext, key);
    const second = encryptApiKey(plaintext, key);

    expect(first.startsWith('v1:')).toBe(true);
    expect(first).not.toContain(plaintext);
    expect(second).not.toBe(first);
    expect(decryptApiKey(first, key)).toBe(plaintext);
    expect(decryptApiKey(second, key)).toBe(plaintext);
  });

  it('rejects tampered ciphertext and wrong keys', () => {
    const key = deriveEncryptionKey('unit-test-secret');
    const otherKey = deriveEncryptionKey('other-secret');
    const encrypted = encryptApiKey('sk-secret-value', key);

    expect(() => decryptApiKey(encrypted, otherKey)).toThrow();
    const raw = Buffer.from(encrypted.slice(3), 'base64');
    raw[raw.length - 1] ^= 0xff;
    expect(() => decryptApiKey('v1:' + raw.toString('base64'), key)).toThrow();
    expect(() => decryptApiKey('not-a-ciphertext', key)).toThrow();
  });

  it('resolves the encryption key with documented fallback order', () => {
    expect(resolveEncryptionKey(createConfig({}))).toBeNull();
    const onlyVision = resolveEncryptionKey(createConfig({ VISION_API_KEY: 'vision-key' }));
    expect(onlyVision?.source).toBe('VISION_API_KEY');
    const asset = resolveEncryptionKey(createConfig({
      VISION_API_KEY: 'vision-key',
      ASSET_TOKEN_SECRET: 'asset-secret',
    }));
    expect(asset?.source).toBe('ASSET_TOKEN_SECRET');
    const explicit = resolveEncryptionKey(createConfig({
      VISION_API_KEY: 'vision-key',
      ASSET_TOKEN_SECRET: 'asset-secret',
      [AI_SETTINGS_KEY_ENV]: 'explicit-secret',
    }));
    expect(explicit?.source).toBe(AI_SETTINGS_KEY_ENV);
    expect(explicit?.key.equals(deriveEncryptionKey('explicit-secret'))).toBe(true);
    // 空白值视为未配置，继续回退。
    expect(resolveEncryptionKey(createConfig({
      [AI_SETTINGS_KEY_ENV]: '   ',
      VISION_API_KEY: 'vision-key',
    }))?.source).toBe('VISION_API_KEY');
  });

  it('masks API keys without ever returning the full key', () => {
    expect(maskApiKey('sk-1234567890abcd')).toBe('sk-***abcd');
    expect(maskApiKey('generic-secret-key-wxyz')).toBe('***wxyz');
    expect(maskApiKey('short123')).toBe('***');
    expect(maskApiKey('')).toBe('');
    expect(maskApiKey('sk-1234567890abcd')).not.toContain('1234567890');
    expect(maskApiKey('sk-1234')).toBe('***');
  });
});
