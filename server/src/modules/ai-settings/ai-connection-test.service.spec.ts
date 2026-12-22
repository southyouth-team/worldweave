import { Logger } from '@nestjs/common';
import {
  AiConnectionTestService,
  buildAiTestEndpoint,
  sanitizeProviderDetail,
} from './ai-connection-test.service';

const USER_ID = '55555555-5555-4555-8555-555555555555';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function createService(savedKeys: Record<string, string | null> = {}) {
  const settings = {
    getDecryptedApiKey: jest.fn(async (_userId: string, purpose: string) => savedKeys[purpose] ?? null),
  };
  return { service: new AiConnectionTestService(settings as never), settings };
}

describe('buildAiTestEndpoint', () => {
  it('normalizes baseUrl with or without /v1 and never duplicates /v1 or endpoint suffixes', () => {
    expect(buildAiTestEndpoint('https://api.openai.com/v1', 'chat/completions'))
      .toBe('https://api.openai.com/v1/chat/completions');
    expect(buildAiTestEndpoint('https://api.openai.com/v1/', 'chat/completions'))
      .toBe('https://api.openai.com/v1/chat/completions');
    expect(buildAiTestEndpoint('https://api.openai.com/v1/chat/completions', 'chat/completions'))
      .toBe('https://api.openai.com/v1/chat/completions');
    expect(buildAiTestEndpoint('https://api.openai.com/v1/chat/completions/', 'chat/completions'))
      .toBe('https://api.openai.com/v1/chat/completions');
    expect(buildAiTestEndpoint('https://api.openai.com/v1/v1', 'chat/completions'))
      .toBe('https://api.openai.com/v1/chat/completions');
    expect(buildAiTestEndpoint('https://api.deepseek.com', 'chat/completions'))
      .toBe('https://api.deepseek.com/v1/chat/completions');
    expect(buildAiTestEndpoint('https://api.deepseek.com/', 'chat/completions'))
      .toBe('https://api.deepseek.com/v1/chat/completions');
    expect(buildAiTestEndpoint('https://api.openai.com/v1/models', 'models'))
      .toBe('https://api.openai.com/v1/models');
    expect(buildAiTestEndpoint('https://api.example.com/v1/images/generations', 'chat/completions'))
      .toBe('https://api.example.com/v1/chat/completions');
    expect(buildAiTestEndpoint('https://proxy.example.com/openai', 'models'))
      .toBe('https://proxy.example.com/openai/models');
    expect(buildAiTestEndpoint('https://generativelanguage.googleapis.com/v1beta/openai', 'chat/completions'))
      .toBe('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
    expect(buildAiTestEndpoint('http://localhost:11434', 'models'))
      .toBe('http://localhost:11434/v1/models');
  });
});

describe('sanitizeProviderDetail', () => {
  it('redacts API keys, bearer tokens and control characters', () => {
    const detail = sanitizeProviderDetail(
      'Incorrect API key: sk-super-secret-1234 (Bearer sk-super-secret-1234)\u0000\n' + 'x'.repeat(400),
      'sk-super-secret-1234',
    );
    expect(detail).not.toContain('sk-super-secret-1234');
    expect(detail).not.toContain('\u0000');
    expect(detail.length).toBeLessThanOrEqual(200);
  });
});

describe('AiConnectionTestService', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('vision: sends a tiny non-streaming chat completion request and reports success', async () => {
    const { service, settings } = createService();
    const fetchMock = jest.fn().mockResolvedValue(jsonResponse({
      choices: [{ message: { role: 'assistant', content: 'p' } }],
    }));
    global.fetch = fetchMock as never;

    const result = await service.testForUser(USER_ID, {
      purpose: 'vision',
      apiKey: 'sk-user-secret-1234',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.deepseek.com/v1/chat/completions');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer sk-user-secret-1234');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ model: 'deepseek-chat', stream: false });
    expect(Array.isArray(body.messages)).toBe(true);
    expect(body.max_tokens).toBeGreaterThanOrEqual(1);
    expect(body.max_tokens).toBeLessThanOrEqual(5);

    expect(result).toMatchObject({
      ok: true,
      purpose: 'vision',
      model: 'deepseek-chat',
      baseUrl: 'https://api.deepseek.com',
    });
    expect(typeof (result as any).latencyMs).toBe('number');
    expect((result as any).message).toContain('连接成功');
    expect(JSON.stringify(result)).not.toContain('sk-user-secret-1234');
    expect(settings.getDecryptedApiKey).not.toHaveBeenCalled();
  });

  it('vision: falls back to the saved key when apiKey is omitted or blank', async () => {
    const { service, settings } = createService({ vision: 'sk-saved-vision-key' });
    const fetchMock = jest.fn().mockResolvedValue(jsonResponse({ choices: [] }));
    global.fetch = fetchMock as never;

    const result = await service.testForUser(USER_ID, {
      purpose: 'vision',
      apiKey: '   ',
      baseUrl: 'https://api.example.com/v1',
      model: 'chat-model',
    });

    expect(settings.getDecryptedApiKey).toHaveBeenCalledWith(USER_ID, 'vision');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer sk-saved-vision-key');
    expect(result).toMatchObject({ ok: true, purpose: 'vision', model: 'chat-model' });
    expect(JSON.stringify(result)).not.toContain('sk-saved-vision-key');
  });

  it('vision: returns a clear message without calling fetch when no key is provided or saved', async () => {
    const { service, settings } = createService({});
    const fetchMock = jest.fn();
    global.fetch = fetchMock as never;

    const result = await service.testForUser(USER_ID, {
      purpose: 'vision',
      baseUrl: 'https://api.example.com/v1',
      model: 'chat-model',
    });

    expect(settings.getDecryptedApiKey).toHaveBeenCalledWith(USER_ID, 'vision');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: false, purpose: 'vision', model: 'chat-model', latencyMs: 0 });
    expect((result as any).message).toContain('请先填写 API Key');
  });

  it('maps provider HTTP errors to readable Chinese messages without echoing the API key', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined as never);
    const secret = 'sk-super-secret-1234';
    const cases: Array<{ status: number; body?: unknown; expected: string }> = [
      { status: 401, body: { error: { message: 'Incorrect API key provided: ' + secret } }, expected: 'API Key 无效或无权限' },
      { status: 403, body: { error: { message: 'Forbidden ' + secret } }, expected: 'API Key 无效或无权限' },
      { status: 404, body: { error: { message: 'Not Found' } }, expected: 'Base URL 或模型名不存在' },
      { status: 400, body: { error: { message: 'Model Not Exist' } }, expected: '模型名不存在或不可用' },
      { status: 400, body: { error: { code: 'model_not_found', message: 'no such model' } }, expected: '模型名不存在或不可用' },
      { status: 400, body: { error: { message: 'bad parameter ' + secret } }, expected: '请求参数有误' },
      { status: 402, body: { error: { message: 'Insufficient Balance' } }, expected: 'HTTP 402' },
      { status: 429, body: { error: { message: 'rate limit' } }, expected: 'HTTP 429' },
      { status: 500, body: { error: { message: 'internal error ' + secret } }, expected: 'HTTP 500' },
    ];

    for (const testCase of cases) {
      const { service } = createService();
      global.fetch = jest.fn().mockResolvedValue(jsonResponse(testCase.body ?? {}, testCase.status)) as never;
      const result = await service.testForUser(USER_ID, {
        purpose: 'vision',
        apiKey: secret,
        baseUrl: 'https://api.example.com/v1',
        model: 'chat-model',
      });
      expect(result.ok).toBe(false);
      expect((result as any).message).toContain(testCase.expected);
      expect((result as any).message).not.toContain(secret);
      expect(JSON.stringify(result)).not.toContain(secret);
    }
    const logged = warn.mock.calls.flat().join(' ');
    expect(logged).not.toContain(secret);
  });

  it('maps timeout and network errors to readable messages', async () => {
    const timeoutError = new Error('The operation was aborted due to timeout');
    timeoutError.name = 'TimeoutError';
    const { service } = createService();
    global.fetch = jest.fn().mockRejectedValue(timeoutError) as never;

    const timedOut = await service.testForUser(USER_ID, {
      purpose: 'vision',
      apiKey: 'sk-timeout-key',
      baseUrl: 'https://api.example.com/v1',
      model: 'chat-model',
    });
    expect(timedOut.ok).toBe(false);
    expect((timedOut as any).message).toContain('超时');

    global.fetch = jest.fn().mockRejectedValue(new TypeError('fetch failed')) as never;
    const network = await service.testForUser(USER_ID, {
      purpose: 'vision',
      apiKey: 'sk-timeout-key',
      baseUrl: 'https://api.example.com/v1',
      model: 'chat-model',
    });
    expect(network.ok).toBe(false);
    expect((network as any).message).toContain('无法连接');
    expect(JSON.stringify(network)).not.toContain('sk-timeout-key');
  });

  it('image: uses GET /models to validate key, base URL and model without generating an image', async () => {
    const { service } = createService();
    const fetchMock = jest.fn().mockResolvedValue(jsonResponse({
      object: 'list',
      data: [{ id: 'img-model-a' }, { id: 'img-model-b' }],
    }));
    global.fetch = fetchMock as never;

    const result = await service.testForUser(USER_ID, {
      purpose: 'image',
      apiKey: 'sk-image-secret-9876',
      baseUrl: 'https://api.deepseek.com',
      model: 'img-model-a',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.deepseek.com/v1/models');
    expect(init.method).toBe('GET');
    expect(init.headers.Authorization).toBe('Bearer sk-image-secret-9876');
    expect(init.body).toBeUndefined();
    expect(url).not.toContain('images/generations');
    expect(result).toMatchObject({
      ok: true,
      purpose: 'image',
      model: 'img-model-a',
      baseUrl: 'https://api.deepseek.com',
    });
    expect(JSON.stringify(result)).not.toContain('sk-image-secret-9876');
  });

  it('image: supports models arrays, { models: [{ name }] } and warns when the model is missing', async () => {
    const { service } = createService();
    global.fetch = jest.fn().mockResolvedValue(jsonResponse({
      models: [{ name: 'models/img-a' }, { id: 'other' }],
    })) as never;

    const present = await service.testForUser(USER_ID, {
      purpose: 'image',
      apiKey: 'sk-image-secret-9876',
      baseUrl: 'http://localhost:9000/v1',
      model: 'img-a',
    });
    expect(present.ok).toBe(true);

    global.fetch = jest.fn().mockResolvedValue(jsonResponse({ data: [{ id: 'img-a' }] })) as never;
    const missing = await service.testForUser(USER_ID, {
      purpose: 'image',
      apiKey: 'sk-image-secret-9876',
      baseUrl: 'http://localhost:9000/v1',
      model: 'img-missing',
    });
    expect(missing.ok).toBe(false);
    expect((missing as any).message).toContain('未找到模型');
    expect((missing as any).message).toContain('img-missing');
  });

  it('image: explains clearly when /models is unavailable or returns an unexpected payload', async () => {
    const { service } = createService();
    global.fetch = jest.fn().mockResolvedValue(jsonResponse({ error: { message: 'not found' } }, 404)) as never;
    const notFound = await service.testForUser(USER_ID, {
      purpose: 'image',
      apiKey: 'sk-image-secret-9876',
      baseUrl: 'https://api.example.com/v1',
      model: 'img-model',
    });
    expect(notFound.ok).toBe(false);
    expect((notFound as any).message).toContain('/models');
    expect((notFound as any).message).toContain('404');
    expect((notFound as any).message).not.toContain('sk-image-secret-9876');

    global.fetch = jest.fn().mockResolvedValue(jsonResponse({}, 401)) as never;
    const unauthorized = await service.testForUser(USER_ID, {
      purpose: 'image',
      apiKey: 'sk-image-secret-9876',
      baseUrl: 'https://api.example.com/v1',
      model: 'img-model',
    });
    expect(unauthorized.ok).toBe(false);
    expect((unauthorized as any).message).toContain('API Key 无效或无权限');

    global.fetch = jest.fn().mockResolvedValue(new Response('<html>ok</html>', { status: 200 })) as never;
    const html = await service.testForUser(USER_ID, {
      purpose: 'image',
      apiKey: 'sk-image-secret-9876',
      baseUrl: 'https://api.example.com/v1',
      model: 'img-model',
    });
    expect(html.ok).toBe(false);
    expect((html as any).message).toContain('JSON');

    global.fetch = jest.fn().mockResolvedValue(jsonResponse({ data: [] })) as never;
    const empty = await service.testForUser(USER_ID, {
      purpose: 'image',
      apiKey: 'sk-image-secret-9876',
      baseUrl: 'https://api.example.com/v1',
      model: 'img-model',
    });
    expect(empty.ok).toBe(false);
    expect((empty as any).message).toContain('模型列表');
  });

  it('supports testing both purposes in one grouped request and returns per-purpose results', async () => {
    const { service } = createService();
    const fetchMock = jest.fn().mockImplementation(async (url: string, init: any) => {
      if (init.method === 'GET') return jsonResponse({ data: [{ id: 'img-model' }] });
      return jsonResponse({ choices: [] });
    });
    global.fetch = fetchMock as never;

    const result = await service.testForUser(USER_ID, {
      vision: { apiKey: 'sk-vision-key', baseUrl: 'https://vision.example.com/v1', model: 'chat-model' },
      image: { apiKey: 'sk-image-key', baseUrl: 'https://image.example.com/v1', model: 'img-model' },
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      ok: true,
      results: {
        vision: { ok: true, purpose: 'vision', model: 'chat-model' },
        image: { ok: true, purpose: 'image', model: 'img-model' },
      },
    });
    expect(JSON.stringify(result)).not.toContain('sk-vision-key');
    expect(JSON.stringify(result)).not.toContain('sk-image-key');
  });

  it('preserves the apiKey field validation errors without echoing secrets', async () => {
    const { service } = createService();
    await expect(service.testForUser(USER_ID, {
      purpose: 'vision',
      apiKey: 'sk-secret bad',
      baseUrl: 'https://api.example.com/v1',
      model: 'chat-model',
    })).rejects.toThrow('API Key 不能包含空白或控制字符');
    await expect(service.testForUser(USER_ID, {
      purpose: 'vision',
      baseUrl: 'ftp://example.com/v1',
      model: 'chat-model',
    })).rejects.toThrow('仅支持 http:// 或 https://');
  });
});
