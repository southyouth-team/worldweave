import { ServiceUnavailableException } from '@nestjs/common';
import { AiCredentialsService } from './ai-credentials.service';
import {
  AI_DEFAULT_API_DISABLED_MESSAGE,
  resolveSiteAiCredentials,
  isSiteAiDefaultAvailable,
} from './ai-credentials.site';

const USER_ID = '22222222-2222-4222-8222-222222222222';

function createConfig(values: Record<string, string | undefined>) {
  return { get: (key: string) => values[key] } as never;
}

function createService(
  configValues: Record<string, string | undefined>,
  groups: Record<string, any> = {},
  aiDefaultApiEnabled?: boolean,
  getUserRole: jest.Mock = jest.fn(async () => 'member'),
) {
  const settings = {
    getDecryptedGroup: jest.fn(async (_userId: string, purpose: string) => groups[purpose] || null),
    getUserRole,
  };
  const siteSettings = aiDefaultApiEnabled === undefined
    ? undefined
    : {
      load: jest.fn(async () => ({
        settings: { aiDefaultApiEnabled },
        updatedAt: null,
      })),
    };
  const service = new AiCredentialsService(
    createConfig(configValues) as never,
    settings as never,
    siteSettings as never,
  );
  return { service, settings, siteSettings, getUserRole };
}

describe('AiCredentialsService', () => {
  it('uses the user group when that purpose is fully configured', async () => {
    const { service, settings } = createService(
      { VISION_API_KEY: 'site-key', VISION_MODEL: 'site-model' },
      { vision: { apiKey: 'user-key', baseUrl: 'https://user.example.com/v1', model: 'user-model' } },
    );

    const resolved = await service.resolve('vision', USER_ID);

    expect(resolved).toEqual({
      apiKey: 'user-key',
      baseUrl: 'https://user.example.com/v1',
      model: 'user-model',
      source: 'user',
    });
    expect(settings.getDecryptedGroup).toHaveBeenCalledWith(USER_ID, 'vision');
  });

  it('falls back to site defaults when the user has no config or no user id', async () => {
    const { service, settings } = createService({
      VISION_API_KEY: 'site-key',
      VISION_MODEL: 'site-model',
      VISION_API_BASE_URL: 'http://site.local/v1/',
    });

    expect(await service.resolve('vision')).toEqual({
      apiKey: 'site-key',
      baseUrl: 'http://site.local/v1',
      model: 'site-model',
      source: 'site',
    });
    expect(await service.resolve('vision', null)).toMatchObject({ apiKey: 'site-key', source: 'site' });
    expect(await service.resolve('vision', USER_ID)).toMatchObject({ apiKey: 'site-key', source: 'site' });
    expect(settings.getDecryptedGroup).toHaveBeenCalledWith(USER_ID, 'vision');
  });

  it('does not reuse the user vision model for image generation and keeps image env fallback', async () => {
    const { service } = createService(
      {
        VISION_API_KEY: 'site-vision-key',
        VISION_API_BASE_URL: 'http://site-vision.local/v1',
        VISION_MODEL: 'site-vision-model',
      },
      { vision: { apiKey: 'user-vision-key', baseUrl: 'https://user-vision.example.com/v1', model: 'user-chat-model' } },
    );

    const imageCredentials = await service.resolve('image', USER_ID);
    expect(imageCredentials).toEqual({
      apiKey: 'site-vision-key',
      baseUrl: 'http://site-vision.local/v1',
      model: 'gpt-image-2',
      source: 'site',
    });
    expect(imageCredentials.apiKey).not.toBe('user-vision-key');
    expect((await service.resolve('vision', USER_ID)).source).toBe('user');
  });

  it('prefers IMAGE_* env vars for image and falls back to VISION_* when absent', () => {
    expect(resolveSiteAiCredentials(createConfig({
      IMAGE_API_KEY: 'image-key',
      IMAGE_API_BASE_URL: 'http://image.local/v1/',
      IMAGE_MODEL: 'custom-image-model',
      VISION_API_KEY: 'vision-key',
      VISION_MODEL: 'chat-model',
      VISION_API_BASE_URL: 'http://vision.local/v1',
    }), 'image')).toEqual({
      apiKey: 'image-key',
      baseUrl: 'http://image.local/v1',
      model: 'custom-image-model',
      source: 'site',
    });

    expect(resolveSiteAiCredentials(createConfig({
      VISION_API_KEY: 'vision-key',
      VISION_MODEL: 'chat-model',
      VISION_API_BASE_URL: 'http://vision.local/v1/',
    }), 'image')).toEqual({
      apiKey: 'vision-key',
      baseUrl: 'http://vision.local/v1',
      model: 'gpt-image-2',
      source: 'site',
    });

    expect(resolveSiteAiCredentials(createConfig({}), 'vision')).toEqual({
      apiKey: '',
      baseUrl: 'https://api.openai.com/v1',
      model: '',
      source: 'site',
    });
  });

  it('keeps the scene assistant legacy vision fallback that may reuse IMAGE_* env vars', () => {
    expect(resolveSiteAiCredentials(createConfig({
      IMAGE_API_KEY: 'image-only-key',
      IMAGE_API_BASE_URL: 'http://image.local/v1/',
      VISION_MODEL: 'chat-model',
    }), 'vision', { allowImageEnvFallback: true })).toEqual({
      apiKey: 'image-only-key',
      baseUrl: 'http://image.local/v1',
      model: 'chat-model',
      source: 'site',
    });
  });

  it('reports site default availability per purpose', () => {
    expect(isSiteAiDefaultAvailable(createConfig({}), 'vision')).toBe(false);
    expect(isSiteAiDefaultAvailable(createConfig({ VISION_API_KEY: 'k' }), 'vision')).toBe(false);
    expect(isSiteAiDefaultAvailable(createConfig({ VISION_API_KEY: 'k', VISION_MODEL: 'm' }), 'vision')).toBe(true);
    expect(isSiteAiDefaultAvailable(createConfig({ VISION_API_KEY: 'k' }), 'image')).toBe(true);
    expect(isSiteAiDefaultAvailable(createConfig({ IMAGE_API_KEY: 'k' }), 'image')).toBe(true);
    expect(isSiteAiDefaultAvailable(createConfig({}), 'image')).toBe(false);
  });

  it('rejects site default fallback for members and unknown users when aiDefaultApiEnabled is false', async () => {
    const configValues = {
      IMAGE_API_KEY: 'site-image-key',
      IMAGE_MODEL: 'site-image-model',
      VISION_API_KEY: 'site-vision-key',
      VISION_MODEL: 'site-vision-model',
    };
    const { service, getUserRole } = createService(configValues, {}, false);

    for (const purpose of ['vision', 'image'] as const) {
      await expect(service.resolve(purpose, USER_ID)).rejects.toBeInstanceOf(ServiceUnavailableException);
      await expect(service.resolve(purpose, USER_ID)).rejects.toThrow(AI_DEFAULT_API_DISABLED_MESSAGE);
      await expect(service.resolve(purpose, null)).rejects.toThrow(AI_DEFAULT_API_DISABLED_MESSAGE);
      await expect(service.resolve(purpose)).rejects.toThrow('站点已关闭默认 AI API，请在「AI 设置」中填写自己的 API Key、Base URL 和模型名');
    }
    await expect(service.resolve('vision', USER_ID, { allowImageEnvFallback: true }))
      .rejects.toThrow(AI_DEFAULT_API_DISABLED_MESSAGE);
    await expect(service.isSiteDefaultAvailable('vision')).resolves.toBe(false);
    await expect(service.isSiteDefaultAvailable('image')).resolves.toBe(false);
    expect(getUserRole).toHaveBeenCalledWith(USER_ID);
  });

  it('allows admins resolved from the database to fall back to site defaults when the member switch is off', async () => {
    const configValues = {
      IMAGE_API_KEY: 'site-image-key',
      IMAGE_API_BASE_URL: 'http://site-image.local/v1',
      IMAGE_MODEL: 'site-image-model',
      VISION_API_KEY: 'site-vision-key',
      VISION_API_BASE_URL: 'http://site-vision.local/v1',
      VISION_MODEL: 'site-vision-model',
    };
    const getUserRole = jest.fn(async () => 'admin');
    const { service } = createService(configValues, {}, false, getUserRole);

    await expect(service.resolve('vision', USER_ID)).resolves.toEqual({
      apiKey: 'site-vision-key',
      baseUrl: 'http://site-vision.local/v1',
      model: 'site-vision-model',
      source: 'site',
    });
    await expect(service.resolve('image', USER_ID)).resolves.toEqual({
      apiKey: 'site-image-key',
      baseUrl: 'http://site-image.local/v1',
      model: 'site-image-model',
      source: 'site',
    });
    await expect(service.resolve('vision', USER_ID, { allowImageEnvFallback: true }))
      .resolves.toMatchObject({ apiKey: 'site-vision-key', source: 'site' });
    await expect(service.isSiteDefaultAvailable('vision', USER_ID)).resolves.toBe(true);
    expect(getUserRole).toHaveBeenCalledWith(USER_ID);
  });

  it('allows admins whose role is supplied by the server session without an extra role lookup', async () => {
    const getUserRole = jest.fn(async () => 'member');
    const { service } = createService(
      { VISION_API_KEY: 'site-key', VISION_MODEL: 'site-model' },
      {},
      false,
      getUserRole,
    );

    await expect(service.resolve('vision', USER_ID, { role: 'admin' })).resolves.toEqual({
      apiKey: 'site-key',
      baseUrl: 'https://api.openai.com/v1',
      model: 'site-model',
      source: 'site',
    });
    expect(getUserRole).not.toHaveBeenCalled();
  });

  it('keeps user-owned credentials ahead of site defaults even for admins when the switch is off', async () => {
    const { service } = createService(
      { VISION_API_KEY: 'site-key', VISION_MODEL: 'site-model' },
      { vision: { apiKey: 'user-key', baseUrl: 'https://user.example.com/v1', model: 'user-model' } },
      false,
      jest.fn(async () => 'admin'),
    );

    await expect(service.resolve('vision', USER_ID)).resolves.toEqual({
      apiKey: 'user-key',
      baseUrl: 'https://user.example.com/v1',
      model: 'user-model',
      source: 'user',
    });
  });

  it('keeps the caller not-configured error for admins when the site env lacks that purpose', async () => {
    const { service } = createService({}, {}, false, jest.fn(async () => 'admin'));

    await expect(service.resolve('vision', USER_ID)).resolves.toEqual({
      apiKey: '',
      baseUrl: 'https://api.openai.com/v1',
      model: '',
      source: 'site',
    });
    await expect(service.resolve('image', USER_ID)).resolves.toEqual({
      apiKey: '',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-image-2',
      source: 'site',
    });
    await expect(service.isSiteDefaultAvailable('vision', USER_ID)).resolves.toBe(false);
    await expect(service.isSiteDefaultAvailable('image', USER_ID)).resolves.toBe(false);
  });

  it('never treats unknown roles or failed role lookups as admins when the switch is off', async () => {
    const configValues = { VISION_API_KEY: 'site-key', VISION_MODEL: 'site-model' };

    for (const lookup of [
      jest.fn(async () => null),
      jest.fn(async () => 'member'),
      jest.fn(async () => { throw new Error('db unavailable'); }),
    ]) {
      const { service } = createService(configValues, {}, false, lookup);
      await expect(service.resolve('vision', USER_ID)).rejects.toBeInstanceOf(ServiceUnavailableException);
      await expect(service.resolve('vision', USER_ID)).rejects.toThrow(AI_DEFAULT_API_DISABLED_MESSAGE);
    }

    const invalidRoleLookup = jest.fn(async () => 'member');
    const { service } = createService(configValues, {}, false, invalidRoleLookup);
    await expect(service.resolve('vision', USER_ID, { role: 'superadmin' as never }))
      .rejects.toThrow(AI_DEFAULT_API_DISABLED_MESSAGE);
    expect(invalidRoleLookup).toHaveBeenCalledWith(USER_ID);
  });

  it('still resolves user-owned credentials when aiDefaultApiEnabled is false', async () => {
    const { service } = createService(
      { VISION_API_KEY: 'site-key', VISION_MODEL: 'site-model', IMAGE_API_KEY: 'site-image-key' },
      {
        vision: { apiKey: 'user-vision-key', baseUrl: 'https://vision.example.com/v1', model: 'user-chat' },
        image: { apiKey: 'user-image-key', baseUrl: 'https://image.example.com/v1', model: 'user-image' },
      },
      false,
    );

    await expect(service.resolve('vision', USER_ID)).resolves.toEqual({
      apiKey: 'user-vision-key',
      baseUrl: 'https://vision.example.com/v1',
      model: 'user-chat',
      source: 'user',
    });
    await expect(service.resolve('image', USER_ID)).resolves.toEqual({
      apiKey: 'user-image-key',
      baseUrl: 'https://image.example.com/v1',
      model: 'user-image',
      source: 'user',
    });
    // 只配置了 vision 的用户，在关闭站点默认后图像生成仍应被拒绝（不复用 vision，也不回退站点）。
    const { service: partial } = createService(
      { VISION_API_KEY: 'site-vision-key', VISION_MODEL: 'site-vision-model' },
      { vision: { apiKey: 'user-vision-key', baseUrl: 'https://vision.example.com/v1', model: 'user-chat' } },
      false,
    );
    await expect(partial.resolve('image', USER_ID)).rejects.toThrow(AI_DEFAULT_API_DISABLED_MESSAGE);
  });

  it('keeps site fallback when the admin switch is explicitly enabled', async () => {
    const { service, siteSettings } = createService(
      { VISION_API_KEY: 'site-key', VISION_MODEL: 'site-model' },
      {},
      true,
    );
    await expect(service.resolve('vision', USER_ID)).resolves.toMatchObject({
      apiKey: 'site-key',
      source: 'site',
    });
    expect(siteSettings?.load).toHaveBeenCalled();
    await expect(service.isSiteDefaultAvailable('vision')).resolves.toBe(true);
  });
});
