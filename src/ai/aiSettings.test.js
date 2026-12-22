import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AI_SETTINGS_PATH,
  buildAiSettingsPayload,
  createAiSettingsClient,
  createAiSettingsForm,
  describeEffectiveSource,
  hasAiSettingsPayload,
} from './aiSettings.js'

const BASE_URL = 'http://localhost:3001/api/v1'

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function createClient(fetchMock, devUserId = 'dev-user-1') {
  return createAiSettingsClient({ baseUrl: BASE_URL + '/', devUserId, fetchImpl: fetchMock })
}

const statusPayload = {
  vision: {
    configured: true,
    apiKeyMasked: 'sk-***abcd',
    baseUrl: 'https://vision.example.com/v1',
    model: 'chat-model',
    effectiveSource: 'user',
  },
  image: {
    configured: false,
    apiKeyMasked: null,
    baseUrl: null,
    model: null,
    effectiveSource: 'site',
  },
  siteDefaults: { vision: true, image: true },
}

describe('aiSettings API 客户端', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('GET 请求走 /me/ai-settings，携带 Cookie 与开发身份头', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(statusPayload))
    const client = createClient(fetchMock)

    const result = await client.getSettings()

    expect(result).toEqual(statusPayload)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe(`${BASE_URL}${AI_SETTINGS_PATH}`)
    expect(options.method).toBe('GET')
    expect(options.credentials).toBe('include')
    expect(options.headers['X-Dev-User-Id']).toBe('dev-user-1')
    expect(options.body).toBeUndefined()
  })

  it('PUT 发送 JSON 配置，DELETE 清除全部配置', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => jsonResponse(statusPayload))
    const client = createClient(fetchMock)
    const payload = { vision: { apiKey: 'sk-new-key', baseUrl: 'https://v.example.com/v1', model: 'chat' } }

    await client.saveSettings(payload)
    await client.clearSettings()

    const putCall = fetchMock.mock.calls[0]
    expect(putCall[1].method).toBe('PUT')
    expect(putCall[1].headers['Content-Type']).toBe('application/json')
    expect(JSON.parse(putCall[1].body)).toEqual(payload)
    expect(putCall[1].credentials).toBe('include')

    const deleteCall = fetchMock.mock.calls[1]
    expect(deleteCall[1].method).toBe('DELETE')
    expect(deleteCall[1].body).toBeUndefined()
    expect(deleteCall[1].credentials).toBe('include')
  })

  it('未提供 devUserId 时不发送开发身份头，未注入 fetch 时使用 globalThis.fetch', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(statusPayload))
    vi.stubGlobal('fetch', fetchMock)
    const client = createAiSettingsClient({ baseUrl: BASE_URL })

    await client.getSettings()

    expect(fetchMock.mock.calls[0][1].headers['X-Dev-User-Id']).toBeUndefined()
    expect(fetchMock.mock.calls[0][1].credentials).toBe('include')
  })

  it('非 2xx 优先透传服务端 message（含数组），网络异常包装为中文错误', async () => {
    const withArray = vi.fn().mockResolvedValue(jsonResponse({ message: ['API Key 不能为空', '模型名不能为空'] }, 400))
    await expect(createClient(withArray).saveSettings({ vision: {} })).rejects.toThrow('API Key 不能为空；模型名不能为空')

    const noMessage = vi.fn().mockResolvedValue(jsonResponse({}, 401))
    await expect(createClient(noMessage).getSettings()).rejects.toThrow('读取 AI 设置失败：HTTP 401')

    const networkError = vi.fn().mockRejectedValue(new Error('Failed to fetch'))
    await expect(createClient(networkError).saveSettings({})).rejects.toThrow('保存 AI 设置失败：网络请求失败')
  })

  it('不把 API Key 写入浏览器本地存储，也不打印到控制台', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(statusPayload))
    const localStorageMock = { setItem: vi.fn(), getItem: vi.fn() }
    const sessionStorageMock = { setItem: vi.fn(), getItem: vi.fn() }
    vi.stubGlobal('localStorage', localStorageMock)
    vi.stubGlobal('sessionStorage', sessionStorageMock)
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const client = createClient(fetchMock)
      await client.saveSettings({ vision: { apiKey: 'sk-should-not-be-stored', baseUrl: 'https://v.example.com', model: 'm' } })
      expect(localStorageMock.setItem).not.toHaveBeenCalled()
      expect(sessionStorageMock.setItem).not.toHaveBeenCalled()
      expect(log).not.toHaveBeenCalled()
      expect(warn).not.toHaveBeenCalled()
      expect(error).not.toHaveBeenCalled()
    } finally {
      log.mockRestore()
      warn.mockRestore()
      error.mockRestore()
      vi.unstubAllGlobals()
    }
  })
})

describe('aiSettings 表单纯逻辑', () => {
  it('从状态初始化表单时回填 baseUrl/model，但 API Key 始终留空', () => {
    const form = createAiSettingsForm(statusPayload)
    expect(form.vision).toEqual({ apiKey: '', baseUrl: 'https://vision.example.com/v1', model: 'chat-model' })
    expect(form.image).toEqual({ apiKey: '', baseUrl: '', model: '' })
    expect(createAiSettingsForm(null)).toEqual({
      vision: { apiKey: '', baseUrl: '', model: '' },
      image: { apiKey: '', baseUrl: '', model: '' },
    })
  })

  it('保存时未配置且留空的用途不提交，已配置用途留空 API Key 表示保留原密钥', () => {
    const untouched = buildAiSettingsPayload(createAiSettingsForm(statusPayload), statusPayload)
    expect(untouched).toEqual({
      vision: { baseUrl: 'https://vision.example.com/v1', model: 'chat-model' },
    })
    expect(hasAiSettingsPayload(untouched)).toBe(true)

    const both = buildAiSettingsPayload({
      vision: { apiKey: '  sk-new-key  ', baseUrl: ' https://new.example.com/v1 ', model: ' new-chat ' },
      image: { apiKey: 'sk-img-key', baseUrl: 'http://localhost:9000/v1', model: 'gpt-image-user' },
    }, { vision: { configured: false }, image: { configured: false }, siteDefaults: {} })
    expect(both).toEqual({
      vision: { apiKey: 'sk-new-key', baseUrl: 'https://new.example.com/v1', model: 'new-chat' },
      image: { apiKey: 'sk-img-key', baseUrl: 'http://localhost:9000/v1', model: 'gpt-image-user' },
    })

    expect(buildAiSettingsPayload({ vision: { apiKey: '', baseUrl: '', model: '' }, image: { apiKey: '', baseUrl: '', model: '' } }, { vision: { configured: false }, image: { configured: false } })).toEqual({})
    expect(hasAiSettingsPayload({})).toBe(false)
  })

  it('描述每种用途当前生效来源', () => {
    expect(describeEffectiveSource(statusPayload, 'vision')).toEqual({ key: 'user', label: '我的配置' })
    expect(describeEffectiveSource(statusPayload, 'image')).toEqual({ key: 'site', label: '站点默认' })
    expect(describeEffectiveSource({
      vision: { configured: false, effectiveSource: 'none' },
      image: { configured: false, effectiveSource: 'none' },
      siteDefaults: { vision: false, image: false },
    }, 'vision')).toEqual({ key: 'none', label: '未配置' })
    expect(describeEffectiveSource(null, 'image')).toEqual({ key: 'none', label: '未配置' })
  })
})
