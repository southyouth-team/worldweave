import { ServiceUnavailableException } from '@nestjs/common';
import { AiCredentialsService } from '../ai-settings/ai-credentials.service';
import { BuildingDesignService } from './building-design.service';
import { ImageGenerationService } from './image-generation.service';
import { RecognitionService } from './recognition.service';
import { SceneAssistantService } from './scene-assistant.service';

const USER_ID = '44444444-4444-4444-8444-444444444444';
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4]);

function createConfig(values: Record<string, string | undefined>) {
  return { get: (key: string, fallback?: string) => (values[key] ?? fallback) } as never;
}

function createCredentials(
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
  const config = createConfig(configValues);
  return {
    config,
    credentials: new AiCredentialsService(config, settings as never, siteSettings as never),
    settings,
    getUserRole,
  };
}

const minimalObjectSpec = {
  schemaVersion: '3.0',
  targetName: '测试盒子',
  category: 'object',
  objectType: '物体',
  visualStyle: 'stylized',
  materials: { body: { color: '#888888', roughness: 0.8, metalness: 0 } },
  componentTree: [
    { id: 'body', name: '主体', primitive: 'box', dimensions: { width: 1, height: 1, depth: 1 }, material: 'body' },
  ],
  parameterSchema: [],
  operations: [],
};

describe('AI 凭证解析接入实际 AI 调用点', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('ImageGenerationService.generate 使用用户图像凭证，站点环境变量仅作回退', async () => {
    const { config, credentials } = createCredentials(
      {
        IMAGE_API_KEY: 'site-image-key',
        IMAGE_API_BASE_URL: 'http://site-image.local/v1',
        IMAGE_MODEL: 'site-image-model',
        VISION_API_KEY: 'site-vision-key',
        VISION_MODEL: 'site-vision-model',
      },
      {
        vision: { apiKey: 'user-vision-key', baseUrl: 'https://user-vision.example.com/v1', model: 'user-chat-model' },
        image: { apiKey: 'user-image-key', baseUrl: 'https://user-image.example.com/v1', model: 'user-image-model' },
      },
    );
    const service = new ImageGenerationService(config, credentials);
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: [{ b64_json: PNG.toString('base64') }] }),
    });
    global.fetch = fetchMock as never;

    const result = await service.generate('校园教学楼', USER_ID);

    expect(fetchMock.mock.calls[0][0]).toBe('https://user-image.example.com/v1/images/generations');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer user-image-key');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toBe('user-image-model');
    expect(result.model).toBe('user-image-model');
  });

  it('用户只配置了文本/视觉模型时，图像生成仍使用站点默认而不是用户的对话模型', async () => {
    const { config, credentials } = createCredentials(
      {
        IMAGE_API_KEY: 'site-image-key',
        IMAGE_API_BASE_URL: 'http://site-image.local/v1',
        IMAGE_MODEL: 'site-image-model',
        VISION_API_KEY: 'site-vision-key',
        VISION_MODEL: 'site-vision-model',
      },
      {
        vision: { apiKey: 'user-vision-key', baseUrl: 'https://user-vision.example.com/v1', model: 'user-chat-model' },
      },
    );
    const service = new ImageGenerationService(config, credentials);
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: [{ b64_json: PNG.toString('base64') }] }),
    });
    global.fetch = fetchMock as never;

    const result = await service.generate('校园教学楼', USER_ID);

    expect(fetchMock.mock.calls[0][0]).toBe('http://site-image.local/v1/images/generations');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer site-image-key');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toBe('site-image-model');
    expect(result.model).toBe('site-image-model');
  });

  it('ImageGenerationService.generateObjectFromPrompt 使用用户视觉凭证发起请求', async () => {
    const { config, credentials } = createCredentials(
      { VISION_API_KEY: 'site-vision-key', VISION_MODEL: 'site-vision-model' },
      { vision: { apiKey: 'user-vision-key', baseUrl: 'https://user-vision.example.com/v1', model: 'user-chat-model' } },
    );
    const service = new ImageGenerationService(config, credentials);
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: JSON.stringify(minimalObjectSpec) } }] }),
    });
    global.fetch = fetchMock as never;

    const result = await service.generateObjectFromPrompt(
      '一个测试盒子', '物体', 'stylized', true, undefined, undefined, USER_ID,
    );

    expect(fetchMock.mock.calls[0][0]).toBe('https://user-vision.example.com/v1/chat/completions');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer user-vision-key');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toBe('user-chat-model');
    expect(result.provider).toBe('https://user-vision.example.com/v1');
    expect(result.model).toBe('user-chat-model');
  });

  it('BuildingDesignService 使用用户视觉凭证识别建筑参考图，同时签名密钥保持服务端环境变量', async () => {
    const { config, credentials } = createCredentials(
      { ASSET_TOKEN_SECRET: 'server-token-secret' },
      { vision: { apiKey: 'user-vision-key', baseUrl: 'https://user-vision.example.com/v1', model: 'user-chat-model' } },
    );
    const service = new BuildingDesignService(config, credentials);
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: JSON.stringify({ template: '教学楼', floors: 4 }) } }] }),
    });
    global.fetch = fetchMock as never;

    const imageDataUrl = 'data:image/png;base64,' + PNG.toString('base64');
    const approval = service.approveReference(imageDataUrl);
    const result = await service.analyzeReference(imageDataUrl, approval.approvalToken, undefined, USER_ID);

    expect(fetchMock.mock.calls[0][0]).toBe('https://user-vision.example.com/v1/chat/completions');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer user-vision-key');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toBe('user-chat-model');
    expect(result.model).toBe('user-chat-model');
    // 设计凭证仍由服务端 ASSET_TOKEN_SECRET 签名并可在另一实例验证。
    const other = new BuildingDesignService(createConfig({ ASSET_TOKEN_SECRET: 'server-token-secret' }));
    expect(other.consumeDesignToken(result.designToken, result.design)).toBe(true);
  });

  it('SceneAssistantService 使用用户视觉凭证，并把请求用户传给模型修改链路', async () => {
    const { config, credentials } = createCredentials(
      {},
      { vision: { apiKey: 'user-vision-key', baseUrl: 'https://user-vision.example.com/v1', model: 'user-chat-model' } },
    );
    const modify = jest.fn().mockResolvedValue({ generatedCode: 'export function createModel() {}' });
    const service = new SceneAssistantService(config, { modifyProceduralObjectFromInstruction: modify } as never, credentials);
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: JSON.stringify({ reply: '无需修改', scopeSummary: '', operations: [], warnings: [] }) } }],
      }),
    });
    global.fetch = fetchMock as never;

    await service.createPlan({ message: '检查场景', sceneObjects: [] }, USER_ID);
    expect(fetchMock.mock.calls[0][0]).toBe('https://user-vision.example.com/v1/chat/completions');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer user-vision-key');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toBe('user-chat-model');

    await service.executeOperation({
      targetId: 'road-1',
      source: 'export function createModel(THREE) { return new THREE.Group(); }',
      instruction: '调整道路',
    }, USER_ID);
    expect(modify.mock.calls[0][11]).toBe(USER_ID);
  });

  it('RecognitionService.recognize 使用发起识图任务的用户凭证', async () => {
    const { config, credentials } = createCredentials(
      {},
      { vision: { apiKey: 'user-vision-key', baseUrl: 'https://user-vision.example.com/v1', model: 'user-chat-model' } },
    );
    const db = {
      query: jest.fn(async (sql: string) => {
        if (/FROM campus_member/.test(sql)) return [{ role: 'owner' }];
        if (/FROM campus_asset WHERE/.test(sql)) return [{ id: '1' }];
        if (/SELECT id,status,created_at FROM campus_recognition_result/.test(sql)) return [];
        if (/INSERT INTO campus_recognition_result/.test(sql)) return [{ id: '9', status: 'queued', created_at: 'now' }];
        return [];
      }),
    };
    const service = new RecognitionService(db as never, config, credentials);
    const result = await service.recognize(USER_ID, '10', '20', '1');
    expect(result).toMatchObject({ id: '9', status: 'queued' });
    expect(await credentials.isSiteDefaultAvailable('vision')).toBe(false);
  });

  it('RecognitionService.recognize 在用户和站点都未配置视觉模型时给出原有中文报错', async () => {
    const { config, credentials } = createCredentials({});
    const db = {
      query: jest.fn(async (sql: string) => {
        if (/FROM campus_member/.test(sql)) return [{ role: 'owner' }];
        if (/FROM campus_asset WHERE/.test(sql)) return [{ id: '1' }];
        return [];
      }),
    };
    const service = new RecognitionService(db as never, config, credentials);
    await expect(service.recognize(USER_ID, '10', '20', '1')).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('站点关闭默认 AI API 时，未配置个人凭证的图像生成与识图均返回清晰 503，且不回退站点 env', async () => {
    const { config, credentials } = createCredentials(
      {
        IMAGE_API_KEY: 'site-image-key',
        IMAGE_API_BASE_URL: 'http://site-image.local/v1',
        IMAGE_MODEL: 'site-image-model',
        VISION_API_KEY: 'site-vision-key',
        VISION_MODEL: 'site-vision-model',
      },
      {},
      false,
    );
    const fetchMock = jest.fn();
    global.fetch = fetchMock as never;

    const imageService = new ImageGenerationService(config, credentials);
    await expect(imageService.generate('校园教学楼', USER_ID)).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(imageService.generate('校园教学楼', USER_ID)).rejects.toThrow('站点已关闭默认 AI API');
    await expect(imageService.generateObjectFromPrompt(
      '一个测试盒子', '物体', 'stylized', true, undefined, undefined, USER_ID,
    )).rejects.toThrow('站点已关闭默认 AI API');

    const db = {
      query: jest.fn(async (sql: string) => {
        if (/FROM campus_member/.test(sql)) return [{ role: 'owner' }];
        if (/FROM campus_asset WHERE/.test(sql)) return [{ id: '1' }];
        return [];
      }),
    };
    const recognition = new RecognitionService(db as never, config, credentials);
    await expect(recognition.recognize(USER_ID, '10', '20', '1')).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(recognition.recognize(USER_ID, '10', '20', '1')).rejects.toThrow(
      '站点已关闭默认 AI API，请在「AI 设置」中填写自己的 API Key、Base URL 和模型名',
    );
    expect(await credentials.isSiteDefaultAvailable('vision')).toBe(false);
    expect(await credentials.isSiteDefaultAvailable('image')).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('站点关闭默认 AI API 时，管理员未配置个人凭证仍回退站点 env 并成功调用 AI', async () => {
    const { config, credentials, getUserRole } = createCredentials(
      {
        IMAGE_API_KEY: 'site-image-key',
        IMAGE_API_BASE_URL: 'http://site-image.local/v1',
        IMAGE_MODEL: 'site-image-model',
        VISION_API_KEY: 'site-vision-key',
        VISION_API_BASE_URL: 'http://site-vision.local/v1',
        VISION_MODEL: 'site-vision-model',
      },
      {},
      false,
      jest.fn(async () => 'admin'),
    );
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: [{ b64_json: PNG.toString('base64') }] }),
    });
    global.fetch = fetchMock as never;

    const imageService = new ImageGenerationService(config, credentials);
    const image = await imageService.generate('校园教学楼', USER_ID);
    expect(fetchMock.mock.calls[0][0]).toBe('http://site-image.local/v1/images/generations');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer site-image-key');
    expect(image.model).toBe('site-image-model');
    expect(getUserRole).toHaveBeenCalledWith(USER_ID);

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ choices: [{ message: { content: JSON.stringify(minimalObjectSpec) } }] }),
    });
    const object = await imageService.generateObjectFromPrompt(
      '一个测试盒子', '物体', 'stylized', true, undefined, undefined, USER_ID,
    );
    expect(fetchMock.mock.calls[1][0]).toBe('http://site-vision.local/v1/chat/completions');
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe('Bearer site-vision-key');
    expect(object.provider).toBe('http://site-vision.local/v1');

    const db = {
      query: jest.fn(async (sql: string) => {
        if (/FROM campus_member/.test(sql)) return [{ role: 'owner' }];
        if (/FROM campus_asset WHERE/.test(sql)) return [{ id: '1' }];
        if (/SELECT id,status,created_at FROM campus_recognition_result/.test(sql)) return [];
        if (/INSERT INTO campus_recognition_result/.test(sql)) return [{ id: '9', status: 'queued', created_at: 'now' }];
        return [];
      }),
    };
    const recognition = new RecognitionService(db as never, config, credentials);
    await expect(recognition.recognize(USER_ID, '10', '20', '1')).resolves.toMatchObject({ id: '9', status: 'queued' });
  });

  it('管理员配置了个人凭证时仍优先使用个人凭证；站点 env 缺少用途默认时保留原有未配置报错', async () => {
    const adminRole = jest.fn(async () => 'admin');
    const { config, credentials } = createCredentials(
      {},
      {
        image: { apiKey: 'user-image-key', baseUrl: 'https://user-image.example.com/v1', model: 'user-image-model' },
      },
      false,
      adminRole,
    );
    const imageService = new ImageGenerationService(config, credentials);
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: [{ b64_json: PNG.toString('base64') }] }),
    });
    global.fetch = fetchMock as never;

    const image = await imageService.generate('校园教学楼', USER_ID);
    expect(fetchMock.mock.calls[0][0]).toBe('https://user-image.example.com/v1/images/generations');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer user-image-key');
    expect(image.model).toBe('user-image-model');

    // 管理员未配置 vision 个人凭证且站点未提供 VISION 配置时，沿用调用点原有「未配置」报错而非 503 开关提示。
    await expect(imageService.generateObjectFromPrompt(
      '一个测试盒子', '物体', 'stylized', true, undefined, undefined, USER_ID,
    )).rejects.toThrow('提示词模型生成未配置视觉模型');

    await expect(imageService.generate('校园教学楼', USER_ID)).resolves.toMatchObject({ model: 'user-image-model' });
    const { credentials: emptyImageCredentials } = createCredentials({}, {}, false, adminRole);
    const emptyImageService = new ImageGenerationService(createConfig({}), emptyImageCredentials);
    await expect(emptyImageService.generate('校园教学楼', USER_ID))
      .rejects.toThrow('图片生成服务未配置鉴权信息');
  });

  it('站点关闭默认 AI API 后，已配置个人图像/视觉凭证的用户仍可正常调用 AI', async () => {
    const { config, credentials } = createCredentials(
      {
        IMAGE_API_KEY: 'site-image-key',
        IMAGE_API_BASE_URL: 'http://site-image.local/v1',
        IMAGE_MODEL: 'site-image-model',
        VISION_API_KEY: 'site-vision-key',
        VISION_MODEL: 'site-vision-model',
      },
      {
        vision: { apiKey: 'user-vision-key', baseUrl: 'https://user-vision.example.com/v1', model: 'user-chat-model' },
        image: { apiKey: 'user-image-key', baseUrl: 'https://user-image.example.com/v1', model: 'user-image-model' },
      },
      false,
    );
    const imageService = new ImageGenerationService(config, credentials);
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: [{ b64_json: PNG.toString('base64') }] }),
    });
    global.fetch = fetchMock as never;

    const image = await imageService.generate('校园教学楼', USER_ID);
    expect(fetchMock.mock.calls[0][0]).toBe('https://user-image.example.com/v1/images/generations');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer user-image-key');
    expect(image.model).toBe('user-image-model');

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ choices: [{ message: { content: JSON.stringify(minimalObjectSpec) } }] }),
    });
    const object = await imageService.generateObjectFromPrompt(
      '一个测试盒子', '物体', 'stylized', true, undefined, undefined, USER_ID,
    );
    expect(fetchMock.mock.calls[1][0]).toBe('https://user-vision.example.com/v1/chat/completions');
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe('Bearer user-vision-key');
    expect(object.provider).toBe('https://user-vision.example.com/v1');
  });
});
