import { BadRequestException } from '@nestjs/common';
import {
  AI_SETTINGS_LIMITS,
  normalizeApiKey,
  normalizeBaseUrl,
  normalizeModelName,
  parseAiConnectionTestRequests,
  parseAiSettingsUpdate,
} from './ai-settings.validation';

describe('ai-settings validation', () => {
  it('normalizes base URLs by trimming whitespace and trailing slashes', () => {
    expect(normalizeBaseUrl('  https://api.example.com/v1///  ')).toBe('https://api.example.com/v1');
    expect(normalizeBaseUrl('http://localhost:11434/v1/')).toBe('http://localhost:11434/v1');
    expect(normalizeBaseUrl('https://api.example.com')).toBe('https://api.example.com');
  });

  it('rejects invalid base URLs with clear Chinese messages', () => {
    expect(() => normalizeBaseUrl('')).toThrow(BadRequestException);
    expect(() => normalizeBaseUrl('   ')).toThrow('请填写 Base URL');
    expect(() => normalizeBaseUrl('not-a-url')).toThrow('不是合法的 URL');
    expect(() => normalizeBaseUrl('not a url')).toThrow('不能包含空白或控制字符');
    expect(() => normalizeBaseUrl('ftp://example.com/v1')).toThrow('仅支持 http:// 或 https://');
    expect(() => normalizeBaseUrl('javascript:alert(1)')).toThrow('仅支持 http:// 或 https://');
    expect(() => normalizeBaseUrl('https://user:pass@example.com/v1')).toThrow('不能包含用户名或密码');
    expect(() => normalizeBaseUrl('https://example.com/v1?x=1')).toThrow('不能包含查询参数或锚点');
    expect(() => normalizeBaseUrl('https://example.com/v1#hash')).toThrow('不能包含查询参数或锚点');
    expect(() => normalizeBaseUrl('https://example.com/v1\u0000')).toThrow(BadRequestException);
    expect(() => normalizeBaseUrl('https://example.com/v 1')).toThrow(BadRequestException);
    expect(() => normalizeBaseUrl('https://example.com/' + 'a'.repeat(AI_SETTINGS_LIMITS.baseUrlMaxLength)))
      .toThrow('不能超过');
    expect(() => normalizeBaseUrl(123)).toThrow('必须是字符串');
  });

  it('validates model names and API keys with length and control character limits', () => {
    expect(normalizeModelName('  deepseek-chat  ')).toBe('deepseek-chat');
    expect(() => normalizeModelName('')).toThrow('请填写模型名');
    expect(() => normalizeModelName('m'.repeat(AI_SETTINGS_LIMITS.modelMaxLength + 1))).toThrow('不能超过');
    expect(() => normalizeModelName('bad\nname')).toThrow('不能包含控制字符');

    expect(normalizeApiKey('  sk-secret  ')).toBe('sk-secret');
    expect(() => normalizeApiKey('')).toThrow('API Key 不能为空');
    expect(() => normalizeApiKey('sk with space')).toThrow('不能包含空白或控制字符');
    expect(() => normalizeApiKey('sk-bad\nline')).toThrow('不能包含空白或控制字符');
    expect(() => normalizeApiKey('k'.repeat(AI_SETTINGS_LIMITS.apiKeyMaxLength + 1))).toThrow('不能超过');
    const secret = 'sk-should-not-leak-abcdef';
    try {
      normalizeApiKey(secret + '\n');
      throw new Error('expected rejection');
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as Error).message).not.toContain(secret);
    }
  });

  it('parses group updates, allows partial groups, clearing and keeping existing key', () => {
    expect(parseAiSettingsUpdate({
      vision: { apiKey: ' sk-vision ', baseUrl: ' https://vision.example.com/v1/ ', model: ' chat-model ' },
    })).toEqual({
      vision: { kind: 'set', apiKey: 'sk-vision', baseUrl: 'https://vision.example.com/v1', model: 'chat-model' },
    });

    expect(parseAiSettingsUpdate({
      vision: { baseUrl: 'https://vision.example.com/v1', model: 'chat-model' },
      image: null,
    })).toEqual({
      vision: { kind: 'set', apiKey: null, baseUrl: 'https://vision.example.com/v1', model: 'chat-model' },
      image: { kind: 'clear' },
    });

    expect(parseAiSettingsUpdate({
      image: { apiKey: '   ', baseUrl: 'http://localhost:8000/v1', model: 'img-model' },
    })).toEqual({
      image: { kind: 'set', apiKey: null, baseUrl: 'http://localhost:8000/v1', model: 'img-model' },
    });

    expect(parseAiSettingsUpdate({ vision: null, image: null })).toEqual({
      vision: { kind: 'clear' },
      image: { kind: 'clear' },
    });
  });

  it('rejects malformed bodies, unknown fields and unknown keys without echoing secrets', () => {
    expect(() => parseAiSettingsUpdate(null)).toThrow('请求体必须是 JSON 对象');
    expect(() => parseAiSettingsUpdate([])).toThrow('请求体必须是 JSON 对象');
    expect(() => parseAiSettingsUpdate({})).toThrow('请至少提供 vision 或 image 配置');
    expect(() => parseAiSettingsUpdate({ openai: {} })).toThrow('不支持的字段：openai');
    expect(() => parseAiSettingsUpdate({ vision: 'text' })).toThrow('配置必须是对象或 null');
    expect(() => parseAiSettingsUpdate({
      vision: { apiKey: 'sk-secret-value', baseUrl: 'https://a.example.com', model: 'm', extra: 1 },
    })).toThrow('包含不支持的字段：extra');
    expect(() => parseAiSettingsUpdate({
      vision: { apiKey: 12345, baseUrl: 'https://a.example.com', model: 'm' },
    })).toThrow('API Key 必须是字符串');
    const secret = 'sk-secret-should-not-appear';
    try {
      parseAiSettingsUpdate({
        vision: { apiKey: secret + ' bad', baseUrl: 'https://a.example.com', model: 'm' },
      });
      throw new Error('expected rejection');
    } catch (error) {
      expect((error as Error).message).not.toContain(secret);
    }
  });
});

describe('ai connection test validation', () => {
  it('parses single-purpose requests with the same rules as saving', () => {
    expect(parseAiConnectionTestRequests({
      purpose: 'vision',
      apiKey: '  sk-test-key  ',
      baseUrl: ' https://api.deepseek.com/ ',
      model: ' deepseek-chat ',
    })).toEqual([{
      purpose: 'vision',
      apiKey: 'sk-test-key',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
    }]);

    expect(parseAiConnectionTestRequests({
      purpose: 'image',
      apiKey: '   ',
      baseUrl: 'https://api.example.com/v1',
      model: 'img-model',
    })).toEqual([{
      purpose: 'image',
      apiKey: null,
      baseUrl: 'https://api.example.com/v1',
      model: 'img-model',
    }]);

    expect(parseAiConnectionTestRequests({
      purpose: 'vision',
      baseUrl: 'https://api.example.com/v1',
      model: 'chat-model',
    })).toEqual([{
      purpose: 'vision',
      apiKey: null,
      baseUrl: 'https://api.example.com/v1',
      model: 'chat-model',
    }]);
  });

  it('parses grouped requests with vision, image or both, consistent with PUT /me/ai-settings', () => {
    expect(parseAiConnectionTestRequests({
      vision: { apiKey: 'sk-v', baseUrl: 'https://v.example.com/v1', model: 'chat' },
      image: { baseUrl: 'https://i.example.com/v1', model: 'img' },
    })).toEqual([
      { purpose: 'vision', apiKey: 'sk-v', baseUrl: 'https://v.example.com/v1', model: 'chat' },
      { purpose: 'image', apiKey: null, baseUrl: 'https://i.example.com/v1', model: 'img' },
    ]);

    expect(parseAiConnectionTestRequests({
      image: { apiKey: null, baseUrl: 'https://i.example.com/v1', model: 'img' },
    })).toEqual([
      { purpose: 'image', apiKey: null, baseUrl: 'https://i.example.com/v1', model: 'img' },
    ]);
  });

  it('rejects malformed connection test bodies without echoing secrets', () => {
    expect(() => parseAiConnectionTestRequests(null)).toThrow('请求体必须是 JSON 对象');
    expect(() => parseAiConnectionTestRequests([])).toThrow('请求体必须是 JSON 对象');
    expect(() => parseAiConnectionTestRequests({})).toThrow('请提供 purpose');
    expect(() => parseAiConnectionTestRequests({ purpose: 'chat', baseUrl: 'https://a.example.com', model: 'm' }))
      .toThrow('purpose 必须是 vision 或 image');
    expect(() => parseAiConnectionTestRequests({ purpose: 'vision', apiKey: 'sk-a', baseUrl: 'not-a-url', model: 'm' }))
      .toThrow('不是合法的 URL');
    expect(() => parseAiConnectionTestRequests({ purpose: 'vision', apiKey: 'sk-a', baseUrl: 'https://a.example.com', model: '  ' }))
      .toThrow('请填写模型名');
    expect(() => parseAiConnectionTestRequests({ purpose: 'vision', apiKey: 'sk-a', baseUrl: 'https://a.example.com', model: 'm', extra: 1 }))
      .toThrow('不支持的字段：extra');
    expect(() => parseAiConnectionTestRequests({ purpose: 'vision', vision: {}, apiKey: 'sk-a', baseUrl: 'https://a.example.com', model: 'm' }))
      .toThrow('不能同时使用 purpose 与 vision/image');
    expect(() => parseAiConnectionTestRequests({ openai: {} })).toThrow('不支持的字段：openai');
    expect(() => parseAiConnectionTestRequests({ vision: null })).toThrow('配置必须是对象');
    expect(() => parseAiConnectionTestRequests({ vision: { apiKey: 123, baseUrl: 'https://a.example.com', model: 'm' } }))
      .toThrow('API Key 必须是字符串');
    expect(() => parseAiConnectionTestRequests({
      vision: { apiKey: 'sk-a', baseUrl: 'https://a.example.com', model: 'm', extra: true },
    })).toThrow('包含不支持的字段：extra');

    const secret = 'sk-secret-should-not-appear';
    try {
      parseAiConnectionTestRequests({
        purpose: 'vision',
        apiKey: secret + ' bad',
        baseUrl: 'https://a.example.com/v1',
        model: 'chat',
      });
      throw new Error('expected rejection');
    } catch (error) {
      expect((error as Error).message).not.toContain(secret);
    }
  });
});
