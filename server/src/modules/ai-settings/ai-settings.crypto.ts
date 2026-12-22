import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/**
 * 用户 AI 凭证加密工具。
 *
 * - 算法：AES-256-GCM，随机 12 字节 IV + 16 字节认证标签；密文格式 `v1:<base64(iv|tag|ciphertext)>`。
 * - 密钥来源（按优先级依次回退）：
 *   1. `AI_SETTINGS_ENCRYPTION_KEY`
 *   2. `ASSET_TOKEN_SECRET`
 *   3. `VISION_API_KEY`
 *   对原始密钥材料做 SHA-256（带固定域分隔前缀）派生出 32 字节密钥，不硬编码任何密钥。
 *   若三者都未配置，则拒绝加密保存；修改密钥后旧密文无法解密，按未配置处理并回退站点默认。
 */
export const AI_SETTINGS_KEY_ENV = 'AI_SETTINGS_ENCRYPTION_KEY';
export const AI_SETTINGS_KEY_FALLBACK_ENVS = ['ASSET_TOKEN_SECRET', 'VISION_API_KEY'] as const;

const CIPHER = 'aes-256-gcm';
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const KEY_LENGTH = 32;
const CIPHERTEXT_PREFIX = 'v1:';
const KEY_DERIVATION_CONTEXT = 'worldweave:user-ai-settings:v1:';

export interface ConfigReader {
  get<T = unknown>(key: string): T;
}

export interface ResolvedEncryptionKey {
  key: Buffer;
  source: string;
}

export function deriveEncryptionKey(secret: string): Buffer {
  if (typeof secret !== 'string' || !secret.trim()) {
    throw new Error('加密密钥材料不能为空');
  }
  return createHash('sha256').update(KEY_DERIVATION_CONTEXT + secret.trim(), 'utf8').digest();
}

export function resolveEncryptionKey(config: Pick<ConfigReader, 'get'>): ResolvedEncryptionKey | null {
  const candidates: string[] = [AI_SETTINGS_KEY_ENV, ...AI_SETTINGS_KEY_FALLBACK_ENVS];
  for (const name of candidates) {
    const raw = config.get<unknown>(name);
    if (typeof raw === 'string' && raw.trim()) {
      return { key: deriveEncryptionKey(raw), source: name };
    }
  }
  return null;
}

export function encryptApiKey(plaintext: string, key: Buffer): string {
  if (typeof plaintext !== 'string' || !plaintext) {
    throw new Error('不能加密空 API Key');
  }
  if (!Buffer.isBuffer(key) || key.length !== KEY_LENGTH) {
    throw new Error('加密密钥长度无效');
  }
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(CIPHER, key, iv, { authTagLength: TAG_LENGTH });
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return CIPHERTEXT_PREFIX + Buffer.concat([iv, tag, ciphertext]).toString('base64');
}

export function decryptApiKey(payload: string, key: Buffer): string {
  if (typeof payload !== 'string' || !payload.startsWith(CIPHERTEXT_PREFIX)) {
    throw new Error('密文格式无效');
  }
  if (!Buffer.isBuffer(key) || key.length !== KEY_LENGTH) {
    throw new Error('加密密钥长度无效');
  }
  const raw = Buffer.from(payload.slice(CIPHERTEXT_PREFIX.length), 'base64');
  if (raw.length <= IV_LENGTH + TAG_LENGTH) {
    throw new Error('密文长度无效');
  }
  const iv = raw.subarray(0, IV_LENGTH);
  const tag = raw.subarray(IV_LENGTH, IV_LENGTH + TAG_LENGTH);
  const ciphertext = raw.subarray(IV_LENGTH + TAG_LENGTH);
  const decipher = createDecipheriv(CIPHER, key, iv, { authTagLength: TAG_LENGTH });
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

/** 生成仅供界面展示的脱敏掩码，任何情况下都不返回完整 key。 */
export function maskApiKey(apiKey: string): string {
  const key = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (!key) return '';
  if (key.length <= 8) return '***';
  const tail = key.slice(-4);
  return key.startsWith('sk-') && key.length >= 12 ? 'sk-***' + tail : '***' + tail;
}
