import { BadRequestException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { decryptApiKey, deriveEncryptionKey } from './ai-settings.crypto';
import { AiSettingsService } from './ai-settings.service';

const USER_ID = '11111111-1111-4111-8111-111111111111';

function createConfig(values: Record<string, string | undefined>) {
  return { get: (key: string) => values[key] } as never;
}

function createDb(options: {
  userExists?: boolean;
  role?: 'admin' | 'member' | null;
  status?: string;
  roleQueryError?: boolean;
} = {}) {
  const rows = new Map<string, Record<string, any>>();
  const query = jest.fn(async (sql: string, params: any[] = []) => {
    if (/^SELECT .*FROM user_ai_settings WHERE user_id = \$1/.test(sql)) {
      const row = rows.get(String(params[0]));
      return row ? [{ ...row }] : [];
    }
    if (/SELECT role, status FROM app_user WHERE id = \$1/.test(sql)) {
      if (options.roleQueryError) throw new Error('role lookup failed');
      if (options.userExists === false || options.role === null) return [];
      return [{ role: options.role ?? 'member', status: options.status ?? 'active' }];
    }
    if (/SELECT id FROM app_user WHERE id = \$1/.test(sql)) {
      return options.userExists === false ? [] : [{ id: params[0] }];
    }
    if (/INSERT INTO user_ai_settings/.test(sql)) {
      const [userId, vk, vb, vm, ik, ib, im] = params;
      rows.set(String(userId), {
        user_id: userId,
        vision_api_key_encrypted: vk,
        vision_base_url: vb,
        vision_model: vm,
        image_api_key_encrypted: ik,
        image_base_url: ib,
        image_model: im,
      });
      return [];
    }
    if (/DELETE FROM user_ai_settings WHERE user_id = \$1/.test(sql)) {
      rows.delete(String(params[0]));
      return [];
    }
    throw new Error('Unexpected SQL in test: ' + sql);
  });
  return { db: { query } as never, rows, query };
}

describe('AiSettingsService', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('encrypts stored keys and never returns plaintext in status responses', async () => {
    const { db, rows } = createDb();
    const config = createConfig({ AI_SETTINGS_ENCRYPTION_KEY: 'test-encryption-key', VISION_API_KEY: 'site-key', VISION_MODEL: 'site-model' });
    const service = new AiSettingsService(db, config as never);

    const status = await service.update(USER_ID, {
      vision: { apiKey: 'sk-user-vision-1234abcd', baseUrl: ' https://user.example.com/v1/ ', model: ' user-chat ' },
    });

    const stored = rows.get(USER_ID)!;
    expect(stored.vision_api_key_encrypted).toMatch(/^v1:/);
    expect(stored.vision_api_key_encrypted).not.toContain('sk-user-vision-1234abcd');
    expect(decryptApiKey(stored.vision_api_key_encrypted, deriveEncryptionKey('test-encryption-key')))
      .toBe('sk-user-vision-1234abcd');
    expect(stored.vision_base_url).toBe('https://user.example.com/v1');
    expect(stored.vision_model).toBe('user-chat');
    expect(stored.image_api_key_encrypted).toBeNull();

    expect(status.vision).toEqual({
      configured: true,
      apiKeyMasked: 'sk-***abcd',
      baseUrl: 'https://user.example.com/v1',
      model: 'user-chat',
      effectiveSource: 'user',
    });
    expect(status.image.configured).toBe(false);
    expect(status.image.apiKeyMasked).toBeNull();
    expect(status.image.effectiveSource).toBe('site');
    expect(status.siteDefaults).toEqual({ vision: true, image: true });
    const serialized = JSON.stringify(status);
    expect(serialized).not.toContain('sk-user-vision-1234abcd');
    expect(serialized).not.toContain(stored.vision_api_key_encrypted);
  });

  it('keeps the existing key when updating a configured group with a blank apiKey', async () => {
    const { db, rows } = createDb();
    const service = new AiSettingsService(db, createConfig({ AI_SETTINGS_ENCRYPTION_KEY: 'test-key' }) as never);
    await service.update(USER_ID, {
      vision: { apiKey: 'sk-existing-secret-abcd', baseUrl: 'https://old.example.com/v1', model: 'old-model' },
    });
    const originalCiphertext = rows.get(USER_ID)!.vision_api_key_encrypted;

    const status = await service.update(USER_ID, {
      vision: { apiKey: '   ', baseUrl: 'https://new.example.com/v1/', model: 'new-model' },
    });

    expect(rows.get(USER_ID)!.vision_api_key_encrypted).toBe(originalCiphertext);
    expect(status.vision).toMatchObject({
      configured: true,
      apiKeyMasked: 'sk-***abcd',
      baseUrl: 'https://new.example.com/v1',
      model: 'new-model',
    });
  });

  it('requires an API key for first-time configuration and supports image-only configuration', async () => {
    const { db, rows } = createDb();
    const service = new AiSettingsService(db, createConfig({ AI_SETTINGS_ENCRYPTION_KEY: 'test-key' }) as never);

    await expect(service.update(USER_ID, {
      vision: { baseUrl: 'https://vision.example.com/v1', model: 'chat' },
    })).rejects.toThrow('首次配置文本/视觉模型时必须填写 API Key');
    expect(rows.has(USER_ID)).toBe(false);

    const status = await service.update(USER_ID, {
      image: { apiKey: 'img-secret-9876wxyz', baseUrl: 'http://localhost:9000/v1', model: 'gpt-image-user' },
    });
    expect(status.vision.configured).toBe(false);
    expect(status.image).toMatchObject({
      configured: true,
      apiKeyMasked: '***wxyz',
      baseUrl: 'http://localhost:9000/v1',
      model: 'gpt-image-user',
      effectiveSource: 'user',
    });
    expect(rows.get(USER_ID)!.vision_api_key_encrypted).toBeNull();
  });

  it('clears a single group with null and clears everything with clear()', async () => {
    const { db, rows } = createDb();
    const service = new AiSettingsService(db, createConfig({ AI_SETTINGS_ENCRYPTION_KEY: 'test-key' }) as never);
    await service.update(USER_ID, {
      vision: { apiKey: 'sk-vision-secret-abcd', baseUrl: 'https://v.example.com/v1', model: 'v-model' },
      image: { apiKey: 'sk-image-secret-wxyz', baseUrl: 'https://i.example.com/v1', model: 'i-model' },
    });

    const afterClearImage = await service.update(USER_ID, { image: null });
    expect(afterClearImage.vision.configured).toBe(true);
    expect(afterClearImage.image.configured).toBe(false);
    expect(rows.get(USER_ID)!.image_api_key_encrypted).toBeNull();
    expect(rows.get(USER_ID)!.image_base_url).toBeNull();

    const afterClearAll = await service.clear(USER_ID);
    expect(afterClearAll.vision.configured).toBe(false);
    expect(afterClearAll.image.configured).toBe(false);
    expect(rows.has(USER_ID)).toBe(false);
  });

  it('treats undecryptable stored keys as unconfigured, warns without secrets, and requires re-entry', async () => {
    const { db, rows } = createDb();
    const service = new AiSettingsService(db, createConfig({ AI_SETTINGS_ENCRYPTION_KEY: 'first-key' }) as never);
    await service.update(USER_ID, {
      vision: { apiKey: 'sk-old-secret-abcd', baseUrl: 'https://v.example.com/v1', model: 'v-model' },
    });
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined as never);

    // 加密密钥变更后，旧密文无法解密。
    const rotated = new AiSettingsService(db, createConfig({
      AI_SETTINGS_ENCRYPTION_KEY: 'rotated-key',
      VISION_API_KEY: 'site-key',
      VISION_MODEL: 'site-model',
    }) as never);
    const status = await rotated.getStatus(USER_ID);
    expect(status.vision.configured).toBe(false);
    expect(status.vision.apiKeyMasked).toBeNull();
    expect(status.vision.effectiveSource).toBe('site');
    expect(await rotated.getDecryptedGroup(USER_ID, 'vision')).toBeNull();
    expect(warn).toHaveBeenCalled();
    const logged = warn.mock.calls.flat().join(' ');
    expect(logged).not.toContain('sk-old-secret-abcd');
    expect(logged).not.toContain(rows.get(USER_ID)!.vision_api_key_encrypted);

    await expect(rotated.update(USER_ID, {
      vision: { baseUrl: 'https://v.example.com/v1', model: 'v-model' },
    })).rejects.toThrow('无法解密');
  });

  it('fails clearly when no server encryption key is available and reports site defaults accurately', async () => {
    const { db } = createDb();
    const service = new AiSettingsService(db, createConfig({}) as never);
    expect((await service.getStatus(USER_ID)).siteDefaults).toEqual({ vision: false, image: false });

    await expect(service.update(USER_ID, {
      vision: { apiKey: 'sk-secret', baseUrl: 'https://v.example.com/v1', model: 'm' },
    })).rejects.toBeInstanceOf(ServiceUnavailableException);

    const imageOnlyDefaults = new AiSettingsService(db, createConfig({ VISION_API_KEY: 'site-key' }) as never);
    expect((await imageOnlyDefaults.getStatus(USER_ID)).siteDefaults).toEqual({ vision: false, image: true });
  });

  it('reflects the aiDefaultApiEnabled switch in siteDefaults without affecting user credentials', async () => {
    const { db, rows } = createDb();
    const config = createConfig({
      AI_SETTINGS_ENCRYPTION_KEY: 'test-key',
      VISION_API_KEY: 'site-key',
      VISION_MODEL: 'site-model',
    });
    const disabledSiteSettings = {
      load: jest.fn(async () => ({
        settings: { aiDefaultApiEnabled: false },
        updatedAt: null,
      })),
    };
    const service = new AiSettingsService(db, config as never, disabledSiteSettings as never);

    const emptyStatus = await service.getStatus(USER_ID);
    expect(emptyStatus.aiDefaultApiEnabled).toBe(false);
    expect(emptyStatus.isAdmin).toBe(false);
    expect(emptyStatus.siteDefaults).toEqual({ vision: false, image: false });
    expect(emptyStatus.vision.effectiveSource).toBe('none');
    expect(emptyStatus.image.effectiveSource).toBe('none');

    await service.update(USER_ID, {
      vision: { apiKey: 'sk-user-secret-abcd', baseUrl: 'https://v.example.com/v1', model: 'v-model' },
    });
    expect(rows.get(USER_ID)!.vision_api_key_encrypted).toMatch(/^v1:/);
    const configuredStatus = await service.getStatus(USER_ID);
    expect(configuredStatus.aiDefaultApiEnabled).toBe(false);
    expect(configuredStatus.siteDefaults).toEqual({ vision: false, image: false });
    expect(configuredStatus.vision).toMatchObject({
      configured: true,
      effectiveSource: 'user',
      apiKeyMasked: 'sk-***abcd',
    });
    expect(configuredStatus.image).toMatchObject({ configured: false, effectiveSource: 'none' });

    const enabledService = new AiSettingsService(db, config as never, {
      load: jest.fn(async () => ({ settings: { aiDefaultApiEnabled: true }, updatedAt: null })),
    } as never);
    const enabledStatus = await enabledService.getStatus(USER_ID);
    expect(enabledStatus.aiDefaultApiEnabled).toBe(true);
    expect(enabledStatus.siteDefaults).toEqual({ vision: true, image: true });
    expect(enabledStatus.image.effectiveSource).toBe('site');
  });

  it('treats admins as exempt from the member switch in siteDefaults and exposes isAdmin', async () => {
    const config = createConfig({
      VISION_API_KEY: 'site-key',
      VISION_MODEL: 'site-model',
      IMAGE_API_KEY: 'site-image-key',
    });
    const disabledSiteSettings = {
      load: jest.fn(async () => ({
        settings: { aiDefaultApiEnabled: false },
        updatedAt: null,
      })),
    };

    const adminDb = createDb({ role: 'admin' });
    const adminService = new AiSettingsService(adminDb.db, config as never, disabledSiteSettings as never);
    const adminStatus = await adminService.getStatus(USER_ID);
    expect(adminStatus.aiDefaultApiEnabled).toBe(false);
    expect(adminStatus.isAdmin).toBe(true);
    expect(adminStatus.siteDefaults).toEqual({ vision: true, image: true });
    expect(adminStatus.vision.effectiveSource).toBe('site');
    expect(adminStatus.image.effectiveSource).toBe('site');

    const memberService = new AiSettingsService(
      createDb({ role: 'member' }).db,
      config as never,
      disabledSiteSettings as never,
    );
    const memberStatus = await memberService.getStatus(USER_ID);
    expect(memberStatus.isAdmin).toBe(false);
    expect(memberStatus.siteDefaults).toEqual({ vision: false, image: false });
    expect(memberStatus.vision.effectiveSource).toBe('none');
    expect(memberStatus.image.effectiveSource).toBe('none');

    // 管理员配置个人凭证后仍优先显示个人凭证来源。
    await adminService.update(USER_ID, {
      vision: { apiKey: 'sk-admin-secret-abcd', baseUrl: 'https://admin.example.com/v1', model: 'admin-model' },
    });
    const configuredAdmin = await adminService.getStatus(USER_ID);
    expect(configuredAdmin.isAdmin).toBe(true);
    expect(configuredAdmin.vision).toMatchObject({
      configured: true,
      effectiveSource: 'user',
      apiKeyMasked: 'sk-***abcd',
    });
    expect(configuredAdmin.image).toMatchObject({ configured: false, effectiveSource: 'site' });

    // 登录会话已提供服务端认证角色时无需重复查库。
    const sessionDb = createDb({ role: 'member' });
    const sessionService = new AiSettingsService(sessionDb.db, config as never, disabledSiteSettings as never);
    const sessionStatus = await sessionService.getStatus(USER_ID, 'admin');
    expect(sessionStatus.isAdmin).toBe(true);
    expect(sessionStatus.siteDefaults).toEqual({ vision: true, image: true });
    expect(sessionDb.query.mock.calls.some(([sql]) => /SELECT role, status FROM app_user/.test(String(sql)))).toBe(false);
  });

  it('keeps the member switch enforced when role lookup fails or the account is not active', async () => {
    const config = createConfig({ VISION_API_KEY: 'site-key', VISION_MODEL: 'site-model' });
    const disabledSiteSettings = {
      load: jest.fn(async () => ({
        settings: { aiDefaultApiEnabled: false },
        updatedAt: null,
      })),
    };

    const failedLookup = new AiSettingsService(
      createDb({ roleQueryError: true }).db,
      config as never,
      disabledSiteSettings as never,
    );
    const failedStatus = await failedLookup.getStatus(USER_ID);
    expect(failedStatus.isAdmin).toBe(false);
    expect(failedStatus.siteDefaults).toEqual({ vision: false, image: false });
    expect(failedStatus.vision.effectiveSource).toBe('none');

    const disabledAdmin = new AiSettingsService(
      createDb({ role: 'admin', status: 'disabled' }).db,
      config as never,
      disabledSiteSettings as never,
    );
    const disabledStatus = await disabledAdmin.getStatus(USER_ID);
    expect(disabledStatus.isAdmin).toBe(false);
    expect(disabledStatus.siteDefaults).toEqual({ vision: false, image: false });
  });

  it('reads a decrypted API key per purpose for connection testing and returns null when absent', async () => {
    const { db } = createDb();
    const service = new AiSettingsService(db, createConfig({ AI_SETTINGS_ENCRYPTION_KEY: 'test-key' }) as never);

    expect(await service.getDecryptedApiKey(USER_ID, 'vision')).toBeNull();
    expect(await service.getDecryptedApiKey('not-a-uuid', 'vision')).toBeNull();

    await service.update(USER_ID, {
      vision: { apiKey: 'sk-vision-secret-abcd', baseUrl: 'https://v.example.com/v1', model: 'v-model' },
    });
    expect(await service.getDecryptedApiKey(USER_ID, 'vision')).toBe('sk-vision-secret-abcd');
    expect(await service.getDecryptedApiKey(USER_ID, 'image')).toBeNull();
  });

  it('rejects non-UUID dev identities and missing accounts on save but still returns site fallback status', async () => {
    const { db } = createDb({ userExists: false });
    const service = new AiSettingsService(db, createConfig({ VISION_API_KEY: 'site-key', VISION_MODEL: 'site-model' }) as never);

    const status = await service.getStatus('map-editor-local');
    expect(status.vision).toMatchObject({ configured: false, effectiveSource: 'site' });
    await expect(service.update('map-editor-local', {
      vision: { apiKey: 'sk-secret', baseUrl: 'https://v.example.com/v1', model: 'm' },
    })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.update(USER_ID, {
      vision: { apiKey: 'sk-secret', baseUrl: 'https://v.example.com/v1', model: 'm' },
    })).rejects.toThrow('当前账号不存在');
  });
});
