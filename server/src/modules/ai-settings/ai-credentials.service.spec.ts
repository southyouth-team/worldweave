import { AiCredentialsService } from './ai-credentials.service';
import { resolveSiteAiCredentials, isSiteAiDefaultAvailable } from './ai-credentials.site';

const USER_ID = '22222222-2222-4222-8222-222222222222';

function createConfig(values: Record<string, string | undefined>) {
  return { get: (key: string) => values[key] } as never;
}

function createService(configValues: Record<string, string | undefined>, groups: Record<string, any> = {}) {
  const settings = {
    getDecryptedGroup: jest.fn(async (_userId: string, purpose: string) => groups[purpose] || null),
  };
  const service = new AiCredentialsService(createConfig(configValues) as never, settings as never);
  return { service, settings };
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
});
