import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { AiCredentialsService } from '../ai-settings/ai-credentials.service';
import { ImageGenerationService } from './image-generation.service';

const USER_ID = '44444444-4444-4444-8444-444444444444';
const PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const JPEG_DATA_URL = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA==';

function createConfig(values: Record<string, string | undefined>) {
  return { get: (key: string, fallback?: string) => (values[key] ?? fallback) } as never;
}

function createBody(overrides: Record<string, unknown> = {}) {
  return {
    assetId: 'sglb-12345678-1234-4123-8123-123456789abc',
    name: '公园长椅',
    originalName: 'bench.glb',
    objectType: 'GLB 模型',
    instruction: '把木板的颜色改成深红色，并隐藏金属螺丝',
    selectedPartId: 'Wood',
    bounds: { width: 2, height: 1, depth: 0.8 },
    parts: [
      {
        id: 'Wood', name: '木板', source: 'glb', materialIds: ['WoodMat'],
        hidden: false, deleted: false, position: [0, 0.4, 0], rotation: [0, 0, 0], scale: [1, 1, 1],
      },
      {
        id: 'Screw', name: '螺丝', source: 'glb', materialIds: ['MetalMat'],
        hidden: false, deleted: false, position: [0.8, 0.5, 0], rotation: [0, 0, 0], scale: [1, 1, 1],
      },
    ],
    materials: [
      { id: 'WoodMat', color: '#aa8855', roughness: 0.7, metalness: 0, opacity: 1, sharedByParts: 1 },
      { id: 'MetalMat', color: '#999999', roughness: 0.3, metalness: 0.9, opacity: 1, sharedByParts: 1 },
    ],
    edits: { version: 1, parts: {}, materials: {}, colliders: { bounds: true } },
    history: [
      { role: 'user', text: '先隐藏螺丝' },
      { role: 'assistant', text: '已隐藏螺丝' },
    ],
    screenshots: [{ label: 'front', imageDataUrl: JPEG_DATA_URL }],
    referenceImageDataUrl: PNG_DATA_URL,
    ...overrides,
  };
}

describe('ImageGenerationService GLB direct AI editing', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  function createService(values: Record<string, string>, credentials?: any) {
    return new ImageGenerationService(createConfig(values), credentials);
  }

  it('使用用户自带视觉凭证并发送 GLB 上下文/历史/截图/参考图，响应不回显 key 或代码字段', async () => {
    const credentials = {
      resolve: jest.fn(async () => ({
        apiKey: 'user-vision-secret-key',
        baseUrl: 'https://user-vision.example.com/v1',
        model: 'user-vision-model',
        source: 'user',
      })),
    };
    const service = createService({
      VISION_API_KEY: 'site-key-should-not-be-used',
      VISION_API_BASE_URL: 'http://site.local/v1',
      VISION_MODEL: 'site-model',
    }, credentials);
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{
          message: {
            content: JSON.stringify({
              reply: '已把木板改为深红色并隐藏螺丝',
              changeSummary: '木板改深红，螺丝隐藏',
              operations: [
                { op: 'setMaterial', partId: 'Wood', color: '#8B0000', roughness: 0.6 },
                { op: 'hidePart', partId: 'Screw' },
                { op: 'eval', code: 'process.exit()' },
              ],
              generatedCode: 'export function createModel() {}',
              apiKey: 'should-never-be-returned',
              baseUrl: 'https://user-vision.example.com/v1',
              model: 'user-vision-model',
            }),
          },
        }],
      }),
    });
    global.fetch = fetchMock as never;

    const result = await service.modifyGlbObjectFromInstruction(createBody(), USER_ID);

    expect(credentials.resolve).toHaveBeenCalledWith('vision', USER_ID);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://user-vision.example.com/v1/chat/completions');
    const request = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer user-vision-secret-key');
    expect(request.model).toBe('user-vision-model');
    expect(request.response_format).toEqual({ type: 'json_object' });
    const systemPrompt = request.messages[0].content;
    expect(systemPrompt).toContain('setMaterial');
    expect(systemPrompt).toContain('addPrimitive');
    expect(systemPrompt).toContain('duplicatePart');
    expect(systemPrompt).toContain('operations');
    expect(systemPrompt).toContain('Never claim to modify geometry inside the original GLB file');
    // 多轮历史 + 当前用户消息（上下文 JSON、截图与参考图）
    expect(request.messages[1]).toEqual({ role: 'user', content: '先隐藏螺丝' });
    expect(request.messages[2]).toEqual({ role: 'assistant', content: '已隐藏螺丝' });
    const userContent = request.messages[3].content;
    expect(Array.isArray(userContent)).toBe(true);
    const context = JSON.parse(userContent[0].text);
    expect(context).toMatchObject({
      assetId: 'sglb-12345678-1234-4123-8123-123456789abc',
      selectedPartId: 'Wood',
      bounds: { width: 2, height: 1, depth: 0.8 },
      instruction: '把木板的颜色改成深红色，并隐藏金属螺丝',
    });
    expect(context.parts.map((part: any) => part.id)).toEqual(['Wood', 'Screw']);
    expect(context.materials.map((item: any) => item.id)).toEqual(['WoodMat', 'MetalMat']);
    expect(context.edits).toEqual(createBody().edits);
    expect(userContent.some((item: any) => item.image_url?.url === JPEG_DATA_URL)).toBe(true);
    expect(userContent.some((item: any) => item.image_url?.url === PNG_DATA_URL)).toBe(true);
    expect(JSON.stringify(request)).not.toContain('site-key-should-not-be-used');

    expect(result).toEqual({
      reply: '已把木板改为深红色并隐藏螺丝',
      changeSummary: '木板改深红，螺丝隐藏',
      operations: [
        { op: 'setMaterial', partId: 'Wood', color: '#8b0000', roughness: 0.6 },
        { op: 'setVisibility', partId: 'Screw', visible: false },
      ],
      generatedAt: expect.any(String),
    });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('user-vision-secret-key');
    expect(serialized).not.toContain('user-vision.example.com');
    expect(serialized).not.toContain('should-never-be-returned');
    expect(serialized).not.toContain('generatedCode');
  });

  it('站点关闭默认 AI API 且用户未配置凭证时拒绝调用上游并给出清晰提示', async () => {
    const settings = {
      getDecryptedGroup: jest.fn(async () => null),
    };
    const siteSettings = {
      load: jest.fn(async () => ({ settings: { aiDefaultApiEnabled: false }, updatedAt: null })),
    };
    const config = createConfig({ VISION_API_KEY: 'site-key', VISION_MODEL: 'site-model' });
    const credentials = new AiCredentialsService(config, settings as never, siteSettings as never);
    const service = createService({ VISION_API_KEY: 'site-key', VISION_MODEL: 'site-model' }, credentials);
    const fetchMock = jest.fn();
    global.fetch = fetchMock as never;

    await expect(service.modifyGlbObjectFromInstruction(createBody(), USER_ID))
      .rejects.toThrow('站点已关闭默认 AI API，请在「AI 设置」中填写自己的 API Key、Base URL 和模型名');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('用户未配置时回退站点默认凭证；上游错误不透出任何密钥或原始响应体', async () => {
    const credentials = {
      resolve: jest.fn(async () => ({
        apiKey: 'site-vision-secret',
        baseUrl: 'http://site-vision.local/v1',
        model: 'site-vision-model',
        source: 'site',
      })),
    };
    const service = createService({}, credentials);
    const fetchMock = jest.fn().mockResolvedValue({
      ok: false,
      status: 500,
      text: async () => 'upstream error: invalid api key site-vision-secret',
    });
    global.fetch = fetchMock as never;

    const error = await service.modifyGlbObjectFromInstruction(createBody(), USER_ID).catch(value => value);
    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect(error.message).toBe('GLB 模型 AI 编辑失败（HTTP 500）');
    expect(JSON.stringify(error.getResponse())).not.toContain('site-vision-secret');
    expect(fetchMock.mock.calls[0][0]).toBe('http://site-vision.local/v1/chat/completions');
  });

  it('AI 返回非 JSON 时携带纠错提示重试一次，仍失败时报错且不返回源码', async () => {
    const credentials = {
      resolve: jest.fn(async () => ({ apiKey: 'k', baseUrl: 'http://vision.local/v1', model: 'm', source: 'user' })),
    };
    const service = createService({}, credentials);
    const valid = JSON.stringify({
      reply: '完成',
      changeSummary: '隐藏螺丝',
      operations: [{ op: 'setVisibility', partId: 'Screw', visible: false }],
    });
    const fetchMock = jest.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: 'not json' } }] }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: valid } }] }) });
    global.fetch = fetchMock as never;

    const result = await service.modifyGlbObjectFromInstruction(createBody(), USER_ID);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.operations).toEqual([{ op: 'setVisibility', partId: 'Screw', visible: false }]);
    const retryRequest = JSON.parse(fetchMock.mock.calls[1][1].body);
    const feedback = retryRequest.messages[retryRequest.messages.length - 1];
    expect(JSON.stringify(feedback.content)).toContain('JSON');

    const alwaysInvalid = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'still not json secret-key-hidden' } }] }),
    });
    global.fetch = alwaysInvalid as never;
    const error = await service.modifyGlbObjectFromInstruction(createBody(), USER_ID).catch(value => value);
    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect(error.message).toContain('不是有效 JSON');
    expect(JSON.stringify(error.getResponse())).not.toContain('secret-key-hidden');
  });

  it('校验指令、参考图、截图与空响应', async () => {
    const credentials = {
      resolve: jest.fn(async () => ({ apiKey: 'k', baseUrl: 'http://vision.local/v1', model: 'm', source: 'user' })),
    };
    const service = createService({}, credentials);
    const fetchMock = jest.fn();
    global.fetch = fetchMock as never;

    await expect(service.modifyGlbObjectFromInstruction({ instruction: '   ' }, USER_ID))
      .rejects.toBeInstanceOf(BadRequestException);
    await expect(service.modifyGlbObjectFromInstruction(createBody({ instruction: '' }), USER_ID))
      .rejects.toThrow('GLB 模型调整指令不能为空');
    await expect(service.modifyGlbObjectFromInstruction(createBody({ referenceImageDataUrl: 'http://evil/x.png' }), USER_ID))
      .rejects.toThrow('调整参考图片格式无效');
    await expect(service.modifyGlbObjectFromInstruction(createBody({
      screenshots: [{ label: 'front', imageDataUrl: 'data:text/html;base64,AAAA' }],
    }), USER_ID)).rejects.toThrow('GLB 模型截图格式无效');
    expect(fetchMock).not.toHaveBeenCalled();

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: '' } }] }),
    }) as never;
    await expect(service.modifyGlbObjectFromInstruction(createBody(), USER_ID))
      .rejects.toThrow('AI 未返回 GLB 模型编辑结果');
  });

  it('超长历史/上下文会被截断且忽略超限 edits', async () => {
    const credentials = {
      resolve: jest.fn(async () => ({ apiKey: 'k', baseUrl: 'http://vision.local/v1', model: 'm', source: 'user' })),
    };
    const service = createService({}, credentials);
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: JSON.stringify({ reply: 'ok', changeSummary: 'ok', operations: [] }) } }],
      }),
    });
    global.fetch = fetchMock as never;
    const history = Array.from({ length: 30 }, (_, index) => ({ role: index % 2 ? 'assistant' : 'user', text: `msg-${index}` }));
    const result = await service.modifyGlbObjectFromInstruction(createBody({
      history,
      edits: { blob: 'x'.repeat(90000) },
    }), USER_ID);
    expect(result.operations).toEqual([]);
    const request = JSON.parse(fetchMock.mock.calls[0][1].body);
    // system + 16 history + 1 current user
    expect(request.messages).toHaveLength(1 + 16 + 1);
    const context = JSON.parse(request.messages[request.messages.length - 1].content[0].text);
    expect(context.edits).toBeNull();
  });
});
