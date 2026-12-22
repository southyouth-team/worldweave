import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AI_SETTINGS_PATH,
  AI_SETTINGS_TEST_PATH,
  DEEPSEEK_RECOMMENDED_BASE_URL,
  DEEPSEEK_RECOMMENDED_VISION_MODEL,
  applyDeepSeekRecommendation,
  buildAiConnectionTestPayload,
  buildAiSettingsPayload,
  canTestAiConnection,
  createAiSettingsClient,
  createAiSettingsForm,
  describeAiSettingsHint,
  describeEffectiveSource,
  formatAiConnectionTestResult,
  hasAiSettingsPayload,
  isAdminSiteDefaultExempt,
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
  aiDefaultApiEnabled: true,
  isAdmin: false,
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

  it('POST /me/ai-settings/test 发送当前表单配置并支持 ok:false 响应', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({
      ok: false,
      purpose: 'vision',
      model: 'deepseek-chat',
      baseUrl: 'https://api.deepseek.com',
      latencyMs: 15,
      message: 'API Key 无效或无权限（HTTP 401），请检查 API Key 是否正确',
    }))
    const client = createClient(fetchMock)
    const payload = {
      purpose: 'vision',
      apiKey: 'sk-test-key',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
    }

    const result = await client.testConnection(payload)

    expect(result.ok).toBe(false)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe(`${BASE_URL}${AI_SETTINGS_TEST_PATH}`)
    expect(options.method).toBe('POST')
    expect(options.credentials).toBe('include')
    expect(options.headers['Content-Type']).toBe('application/json')
    expect(JSON.parse(options.body)).toEqual(payload)
  })

  it('测试连接接口校验错误透传服务端中文 message', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ message: '请填写模型名' }, 400))
    await expect(createClient(fetchMock).testConnection({ purpose: 'vision', baseUrl: 'https://a.example.com', model: '' }))
      .rejects.toThrow('请填写模型名')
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

  it('区分管理员豁免与普通成员的站点默认提示', () => {
    const memberDisabled = {
      vision: { configured: false, effectiveSource: 'none' },
      image: { configured: false, effectiveSource: 'none' },
      siteDefaults: { vision: false, image: false },
      aiDefaultApiEnabled: false,
      isAdmin: false,
    }
    expect(isAdminSiteDefaultExempt(memberDisabled)).toBe(false)
    expect(describeAiSettingsHint(memberDisabled, 'vision', '默认提示')).toEqual({
      key: 'disabled',
      text: '站点已关闭默认 AI API，请填写你自己的 API Key、Base URL 和模型名。',
    })

    const adminExempt = {
      vision: { configured: false, effectiveSource: 'site' },
      image: { configured: false, effectiveSource: 'site' },
      siteDefaults: { vision: true, image: true },
      aiDefaultApiEnabled: false,
      isAdmin: true,
    }
    expect(isAdminSiteDefaultExempt(adminExempt)).toBe(true)
    expect(describeEffectiveSource(adminExempt, 'vision')).toEqual({ key: 'site', label: '站点默认' })
    const adminHint = describeAiSettingsHint(adminExempt, 'vision', '默认提示')
    expect(adminHint.key).toBe('admin-exempt')
    expect(adminHint.text).toContain('管理员不受此限制')
    expect(adminHint.text).toContain('仍可使用站点默认配置')
    expect(adminHint.text).not.toBe('站点已关闭默认 AI API，请填写你自己的 API Key、Base URL 和模型名。')

    const adminPartiallyConfigured = {
      vision: { configured: false, effectiveSource: 'none' },
      image: { configured: false, effectiveSource: 'site' },
      siteDefaults: { vision: false, image: true },
      aiDefaultApiEnabled: false,
      isAdmin: true,
    }
    expect(describeAiSettingsHint(adminPartiallyConfigured, 'vision', '默认提示')).toEqual({
      key: 'unconfigured',
      text: '站点未提供该用途的默认配置，请填写你自己的凭证或联系管理员。',
    })
    expect(describeAiSettingsHint(adminPartiallyConfigured, 'image', '默认提示').key).toBe('admin-exempt')

    const memberEnabled = { ...statusPayload, isAdmin: false }
    expect(describeAiSettingsHint(memberEnabled, 'vision', '默认提示')).toEqual({ key: 'default', text: '默认提示' })

    const memberEnabledMissing = {
      ...memberEnabled,
      vision: { configured: false, effectiveSource: 'none' },
      siteDefaults: { vision: false, image: true },
    }
    expect(describeAiSettingsHint(memberEnabledMissing, 'vision', '默认提示')).toEqual({
      key: 'unconfigured',
      text: '站点未提供该用途的默认配置，请填写你自己的凭证或联系管理员。',
    })
    expect(describeAiSettingsHint(null, 'vision', '默认提示')).toEqual({ key: 'default', text: '默认提示' })
  })

  it('组装测试连接请求体时只提交已填写的 API Key，并根据 Saved 状态判断能否测试', () => {
    expect(buildAiConnectionTestPayload({
      vision: { apiKey: '  sk-typed-key  ', baseUrl: ' https://api.deepseek.com ', model: ' deepseek-chat ' },
      image: { apiKey: '   ', baseUrl: 'https://img.example.com/v1', model: 'img-model' },
    }, 'vision')).toEqual({
      purpose: 'vision',
      apiKey: 'sk-typed-key',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
    })
    expect(buildAiConnectionTestPayload({
      vision: { apiKey: '', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' },
    }, 'vision')).toEqual({
      purpose: 'vision',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
    })

    expect(canTestAiConnection({ vision: { apiKey: '' } }, { vision: { configured: false } }, 'vision')).toBe(false)
    expect(canTestAiConnection({ vision: { apiKey: '' } }, { vision: { configured: true } }, 'vision')).toBe(true)
    expect(canTestAiConnection({ vision: { apiKey: 'sk-typed' } }, { vision: { configured: false } }, 'vision')).toBe(true)
    expect(canTestAiConnection({ vision: { apiKey: '   ' } }, null, 'vision')).toBe(false)
  })

  it('格式化测试连接结果（成功包含模型名与耗时，失败展示中文原因）', () => {
    expect(formatAiConnectionTestResult({
      ok: true,
      model: 'deepseek-chat',
      latencyMs: 123.4,
      message: '连接成功，模型可用',
    })).toEqual({
      ok: true,
      text: '连接成功，模型可用（模型 deepseek-chat，耗时 123 ms）',
    })
    expect(formatAiConnectionTestResult({
      ok: true,
      model: 'img-model',
      latencyMs: 0,
      message: '',
    })).toEqual({
      ok: true,
      text: '连接成功（模型 img-model，耗时 0 ms）',
    })
    expect(formatAiConnectionTestResult({
      ok: false,
      message: 'API Key 无效或无权限（HTTP 401），请检查 API Key 是否正确',
    })).toEqual({
      ok: false,
      text: 'API Key 无效或无权限（HTTP 401），请检查 API Key 是否正确',
    })
    expect(formatAiConnectionTestResult(null)).toEqual({
      ok: false,
      text: '连接测试失败，请检查 API Key、Base URL 和模型名',
    })
  })

  it('填入 DeepSeek 推荐配置时保持通用 OpenAI 兼容且不编造图像模型名', () => {
    const form = createAiSettingsForm(statusPayload)
    const notice = applyDeepSeekRecommendation(form)

    expect(DEEPSEEK_RECOMMENDED_BASE_URL).toBe('https://api.deepseek.com')
    expect(DEEPSEEK_RECOMMENDED_VISION_MODEL).toBe('deepseek-chat')
    expect(form.vision.baseUrl).toBe('https://api.deepseek.com')
    expect(form.vision.model).toBe('deepseek-chat')
    expect(form.image.baseUrl).toBe('https://api.deepseek.com')
    expect(form.image.model).toBe('')
    expect(form.vision.apiKey).toBe('')
    expect(notice).toContain('DeepSeek')
    expect(notice).toContain('https://api.deepseek.com')
  })
})
