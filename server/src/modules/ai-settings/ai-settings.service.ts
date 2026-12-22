import { BadRequestException, Injectable, Logger, Optional, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { SiteSettingsService } from '../site-settings/site-settings.service';
import {
  decryptApiKey,
  encryptApiKey,
  maskApiKey,
  resolveEncryptionKey,
} from './ai-settings.crypto';
import {
  AiUserRole,
  isSiteAiDefaultAvailable,
  normalizeAiUserRole,
} from './ai-credentials.site';
import {
  AI_CREDENTIAL_PURPOSES,
  AI_CREDENTIAL_PURPOSE_LABELS,
  AiCredentialPurpose,
  ParsedAiSettingsUpdate,
  parseAiSettingsUpdate,
} from './ai-settings.validation';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface UserAiSettingsRow {
  user_id: string;
  vision_api_key_encrypted: string | null;
  vision_base_url: string | null;
  vision_model: string | null;
  image_api_key_encrypted: string | null;
  image_base_url: string | null;
  image_model: string | null;
}

interface PurposeColumns {
  encryptedKey: string | null;
  baseUrl: string | null;
  model: string | null;
}

export interface UserAiCredentialGroup {
  apiKey: string;
  baseUrl: string;
  model: string;
}

export interface AiSettingsGroupStatus {
  configured: boolean;
  apiKeyMasked: string | null;
  baseUrl: string | null;
  model: string | null;
  effectiveSource: 'user' | 'site' | 'none';
}

export interface AiSettingsStatus {
  vision: AiSettingsGroupStatus;
  image: AiSettingsGroupStatus;
  /** 当前用户实际可用的站点默认配置（管理员不受成员开关限制）。 */
  siteDefaults: { vision: boolean; image: boolean };
  /** 管理后台「允许成员使用站点默认 AI API」开关当前是否开启（原始开关值）。 */
  aiDefaultApiEnabled: boolean;
  /** 当前用户是否为管理员（服务端权威判断）；管理员不受上述开关限制。 */
  isAdmin: boolean;
}

const SELECT_COLUMNS =
  'user_id, vision_api_key_encrypted, vision_base_url, vision_model, '
  + 'image_api_key_encrypted, image_base_url, image_model';

/**
 * 用户自带 AI 凭证的持久化与状态查询。
 * API Key 只以 AES-256-GCM 密文落库；所有对外响应只返回掩码。
 */
@Injectable()
export class AiSettingsService {
  private readonly logger = new Logger(AiSettingsService.name);

  constructor(
    private readonly db: DataSource,
    private readonly config: ConfigService,
    @Optional() private readonly siteSettings?: SiteSettingsService,
  ) {}

  private async isSiteDefaultApiEnabled(): Promise<boolean> {
    if (!this.siteSettings) return true;
    try {
      const { settings } = await this.siteSettings.load();
      return settings.aiDefaultApiEnabled !== false;
    } catch {
      return true;
    }
  }

  private normalizeUserId(userId: unknown): string | null {
    if (typeof userId !== 'string') return null;
    const trimmed = userId.trim();
    return UUID_PATTERN.test(trimmed) ? trimmed : null;
  }

  private async loadRow(userId: string): Promise<UserAiSettingsRow | null> {
    const normalized = this.normalizeUserId(userId);
    if (!normalized) return null;
    const rows = await this.db.query(
      `SELECT ${SELECT_COLUMNS} FROM user_ai_settings WHERE user_id = $1`,
      [normalized],
    );
    return Array.isArray(rows) && rows.length ? rows[0] as UserAiSettingsRow : null;
  }

  private columnsFor(row: UserAiSettingsRow | null, purpose: AiCredentialPurpose): PurposeColumns {
    if (!row) return { encryptedKey: null, baseUrl: null, model: null };
    if (purpose === 'vision') {
      return {
        encryptedKey: row.vision_api_key_encrypted || null,
        baseUrl: row.vision_base_url || null,
        model: row.vision_model || null,
      };
    }
    return {
      encryptedKey: row.image_api_key_encrypted || null,
      baseUrl: row.image_base_url || null,
      model: row.image_model || null,
    };
  }

  /**
   * 解密用户已保存的 API Key。解密失败（例如加密密钥更换、密文损坏）时返回 null，
   * 仅记录不含密钥的警告，由调用方按未配置处理并回退站点默认。
   */
  private decryptStoredKey(userId: string, purpose: AiCredentialPurpose, encryptedKey: string | null): string | null {
    if (!encryptedKey) return null;
    const resolved = resolveEncryptionKey(this.config);
    if (!resolved) {
      this.logger.warn(
        '无法解密用户 AI 凭证：服务端未配置 AI_SETTINGS_ENCRYPTION_KEY（或 ASSET_TOKEN_SECRET / VISION_API_KEY）'
        + '（purpose=' + purpose + '）',
      );
      return null;
    }
    try {
      return decryptApiKey(encryptedKey, resolved.key);
    } catch {
      this.logger.warn(
        '用户 AI 凭证解密失败，已按未配置处理并回退站点默认（purpose=' + purpose
        + '，加密密钥可能已变更）',
      );
      return null;
    }
  }

  /** 读取当前用户某用途的完整明文凭证组；未配置、格式不完整或解密失败时返回 null。 */
  async getDecryptedGroup(userId: unknown, purpose: AiCredentialPurpose): Promise<UserAiCredentialGroup | null> {
    const normalized = this.normalizeUserId(userId);
    if (!normalized) return null;
    const row = await this.loadRow(normalized);
    if (!row) return null;
    const columns = this.columnsFor(row, purpose);
    if (!columns.encryptedKey || !columns.baseUrl || !columns.model) return null;
    const apiKey = this.decryptStoredKey(normalized, purpose, columns.encryptedKey);
    if (!apiKey) return null;
    return { apiKey, baseUrl: columns.baseUrl, model: columns.model };
  }

  /** 读取当前用户某用途已保存并解密后的 API Key（测试连接时 Key 留空复用已保存 Key）。 */
  async getDecryptedApiKey(userId: unknown, purpose: AiCredentialPurpose): Promise<string | null> {
    const normalized = this.normalizeUserId(userId);
    if (!normalized) return null;
    const row = await this.loadRow(normalized);
    if (!row) return null;
    const columns = this.columnsFor(row, purpose);
    if (!columns.encryptedKey) return null;
    return this.decryptStoredKey(normalized, purpose, columns.encryptedKey);
  }

  /**
   * 按 userId 查询 app_user 表中的真实角色，供开发环境仅传 X-Dev-User-Id 等场景使用。
   * 账号不存在、已停用或查询失败时返回 null，调用方按非管理员处理。
   */
  async getUserRole(userId: unknown): Promise<AiUserRole | null> {
    const normalized = this.normalizeUserId(userId);
    if (!normalized) return null;
    try {
      const rows = await this.db.query(
        'SELECT role, status FROM app_user WHERE id = $1 LIMIT 1',
        [normalized],
      );
      const row = Array.isArray(rows) && rows.length
        ? rows[0] as { role?: unknown; status?: unknown }
        : null;
      if (!row) return null;
      if (row.status !== undefined && row.status !== null && row.status !== 'active') return null;
      return row.role === 'admin' ? 'admin' : 'member';
    } catch {
      // 查询失败时绝不把未知用户当作管理员。
      return null;
    }
  }

  private async isAdminUser(userId: unknown, role?: unknown): Promise<boolean> {
    const normalizedRole = normalizeAiUserRole(role);
    if (normalizedRole === 'admin') return true;
    if (normalizedRole === 'member') return false;
    return (await this.getUserRole(userId)) === 'admin';
  }

  async getStatus(userId: unknown, role?: unknown): Promise<AiSettingsStatus> {
    const normalized = this.normalizeUserId(userId);
    const row = normalized ? await this.loadRow(normalized) : null;
    const aiDefaultApiEnabled = await this.isSiteDefaultApiEnabled();
    const isAdmin = await this.isAdminUser(normalized, role);
    // 开关只约束普通成员：管理员即使未配置个人凭证也始终可以使用站点默认配置。
    const canUseSiteDefaults = aiDefaultApiEnabled || isAdmin;
    const siteDefaults = {
      vision: canUseSiteDefaults && isSiteAiDefaultAvailable(this.config, 'vision'),
      image: canUseSiteDefaults && isSiteAiDefaultAvailable(this.config, 'image'),
    };
    const groupStatus = (purpose: AiCredentialPurpose): AiSettingsGroupStatus => {
      const columns = this.columnsFor(row, purpose);
      let apiKey: string | null = null;
      if (columns.encryptedKey && columns.baseUrl && columns.model && normalized) {
        apiKey = this.decryptStoredKey(normalized, purpose, columns.encryptedKey);
      }
      const configured = Boolean(apiKey && columns.baseUrl && columns.model);
      const effectiveSource = configured ? 'user' : siteDefaults[purpose] ? 'site' : 'none';
      return {
        configured,
        apiKeyMasked: configured && apiKey ? maskApiKey(apiKey) : null,
        baseUrl: configured ? columns.baseUrl : null,
        model: configured ? columns.model : null,
        effectiveSource,
      };
    };
    return {
      vision: groupStatus('vision'),
      image: groupStatus('image'),
      siteDefaults,
      aiDefaultApiEnabled,
      isAdmin,
    };
  }

  async update(userId: unknown, input: unknown, role?: unknown): Promise<AiSettingsStatus> {
    const patch: ParsedAiSettingsUpdate = parseAiSettingsUpdate(input);
    const normalized = this.normalizeUserId(userId);
    if (!normalized) {
      throw new BadRequestException('当前身份不是有效的登录用户 UUID，无法保存个人 AI 设置，请使用账号登录后重试');
    }
    const users = await this.db.query('SELECT id FROM app_user WHERE id = $1', [normalized]);
    if (!Array.isArray(users) || users.length === 0) {
      throw new BadRequestException('当前账号不存在或已被删除，无法保存个人 AI 设置');
    }
    const existingRow = await this.loadRow(normalized);
    const next: Record<AiCredentialPurpose, PurposeColumns> = {
      vision: this.columnsFor(existingRow, 'vision'),
      image: this.columnsFor(existingRow, 'image'),
    };

    for (const purpose of AI_CREDENTIAL_PURPOSES) {
      const groupPatch = patch[purpose];
      if (!groupPatch) continue;
      if (groupPatch.kind === 'clear') {
        next[purpose] = { encryptedKey: null, baseUrl: null, model: null };
        continue;
      }
      const label = AI_CREDENTIAL_PURPOSE_LABELS[purpose];
      const previous = next[purpose];
      let encryptedKey: string | null = null;
      if (groupPatch.apiKey !== null) {
        const resolved = resolveEncryptionKey(this.config);
        if (!resolved) {
          throw new ServiceUnavailableException(
            '服务端未配置 AI_SETTINGS_ENCRYPTION_KEY（也未设置 ASSET_TOKEN_SECRET 或 VISION_API_KEY），无法加密保存个人 AI 凭证，请联系管理员',
          );
        }
        encryptedKey = encryptApiKey(groupPatch.apiKey, resolved.key);
      } else {
        // 更新已配置的组时允许留空 API Key 以保留原 key；首次配置或旧 key 无法解密时必须重新填写。
        const previousKey = previous.encryptedKey
          ? this.decryptStoredKey(normalized, purpose, previous.encryptedKey)
          : null;
        if (!previousKey || !previous.encryptedKey) {
          if (previous.encryptedKey) {
            throw new BadRequestException(
              '已保存的' + label + ' API Key 无法解密（服务端加密密钥可能已变更），请重新填写 API Key',
            );
          }
          throw new BadRequestException('首次配置' + label + '时必须填写 API Key');
        }
        encryptedKey = previous.encryptedKey;
      }
      next[purpose] = { encryptedKey, baseUrl: groupPatch.baseUrl, model: groupPatch.model };
    }

    const allEmpty = AI_CREDENTIAL_PURPOSES.every((purpose) => {
      const columns = next[purpose];
      return !columns.encryptedKey && !columns.baseUrl && !columns.model;
    });
    if (allEmpty) {
      if (existingRow) {
        await this.db.query('DELETE FROM user_ai_settings WHERE user_id = $1', [normalized]);
      }
      this.logger.log('用户 AI 设置已清空');
      return this.getStatus(normalized, role);
    }

    await this.db.query(
      `INSERT INTO user_ai_settings (
         user_id, vision_api_key_encrypted, vision_base_url, vision_model,
         image_api_key_encrypted, image_base_url, image_model
       ) VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (user_id) DO UPDATE SET
         vision_api_key_encrypted = EXCLUDED.vision_api_key_encrypted,
         vision_base_url = EXCLUDED.vision_base_url,
         vision_model = EXCLUDED.vision_model,
         image_api_key_encrypted = EXCLUDED.image_api_key_encrypted,
         image_base_url = EXCLUDED.image_base_url,
         image_model = EXCLUDED.image_model,
         updated_at = now()`,
      [
        normalized,
        next.vision.encryptedKey,
        next.vision.baseUrl,
        next.vision.model,
        next.image.encryptedKey,
        next.image.baseUrl,
        next.image.model,
      ],
    );
    this.logger.log(
      '用户 AI 设置已更新（vision=' + (next.vision.encryptedKey ? 'set' : 'empty')
      + '，image=' + (next.image.encryptedKey ? 'set' : 'empty') + '）',
    );
    return this.getStatus(normalized, role);
  }

  async clear(userId: unknown, role?: unknown): Promise<AiSettingsStatus> {
    const normalized = this.normalizeUserId(userId);
    if (normalized) {
      await this.db.query('DELETE FROM user_ai_settings WHERE user_id = $1', [normalized]);
      this.logger.log('用户 AI 设置已清除');
    }
    return this.getStatus(normalized, role);
  }
}
