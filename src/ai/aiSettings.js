// 用户自带 AI API Key 设置客户端与纯逻辑。
// 安全约束：API Key 只在弹窗输入框中短暂停留，不写入 localStorage/sessionStorage，也不打印到控制台。

export const AI_SETTINGS_PATH = '/me/ai-settings'
export const AI_SETTINGS_PURPOSES = ['vision', 'image']

export const AI_SETTINGS_PURPOSE_META = {
  vision: { label: '文本 / 视觉模型' },
  image: { label: '图像生成模型' },
}

export function defaultAiSettingsApiBase() {
  return import.meta.env?.VITE_API_BASE_URL || 'http://localhost:3001/api/v1'
}

export function createAiSettingsClient({
  baseUrl = defaultAiSettingsApiBase(),
  devUserId = '',
  fetchImpl,
} = {}) {
  if (!baseUrl || typeof baseUrl !== 'string') {
    throw new TypeError('createAiSettingsClient 需要 baseUrl')
  }
  const fetch = fetchImpl || globalThis.fetch
  if (typeof fetch !== 'function') {
    throw new TypeError('当前环境没有可用的 fetch 实现')
  }

  async function request(method, body, fallbackMessage) {
    const headers = { Accept: 'application/json' }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    // 开发环境沿用 X-Dev-User-Id 兼容层；生产环境由同源 Cookie 会话识别用户（credentials: include 保证开发跨端口也带上 Cookie）。
    if (typeof devUserId === 'string' && devUserId.trim()) {
      headers['X-Dev-User-Id'] = devUserId.trim()
    }
    let response
    try {
      response = await fetch(baseUrl.replace(/\/+$/, '') + AI_SETTINGS_PATH, {
        method,
        credentials: 'include',
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
    } catch (error) {
      throw new Error(`${fallbackMessage}：网络请求失败（${error?.message || '未知错误'}）`)
    }
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) {
      const raw = payload?.message ?? payload?.error?.message
      const detail = Array.isArray(raw) ? raw.join('；') : raw
      throw new Error(typeof detail === 'string' && detail.trim() ? detail : `${fallbackMessage}：HTTP ${response.status}`)
    }
    return payload
  }

  return {
    getSettings() {
      return request('GET', undefined, '读取 AI 设置失败')
    },
    saveSettings(payload) {
      return request('PUT', payload, '保存 AI 设置失败')
    },
    clearSettings() {
      return request('DELETE', undefined, '清除 AI 设置失败')
    },
  }
}

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : ''
}

/** 用服务端返回的状态初始化表单；API Key 输入框永远留空，不回显明文。 */
export function createAiSettingsForm(status) {
  const form = {}
  for (const purpose of AI_SETTINGS_PURPOSES) {
    form[purpose] = {
      apiKey: '',
      baseUrl: cleanText(status?.[purpose]?.baseUrl),
      model: cleanText(status?.[purpose]?.model),
    }
  }
  return form
}

/**
 * 把表单转换成 PUT /me/ai-settings 请求体。
 * - 未配置过且整组留空的用途不提交，避免把站点默认误当成用户配置或触发校验错误；
 * - 已配置的用途提交 baseUrl/model；apiKey 留空时省略，由后端保留已保存的 key；
 * - 清除配置使用 null / DELETE 接口，不通过空表单隐式清除。
 */
export function buildAiSettingsPayload(form, status) {
  const payload = {}
  for (const purpose of AI_SETTINGS_PURPOSES) {
    const group = form?.[purpose] || {}
    const apiKey = cleanText(group.apiKey)
    const baseUrl = cleanText(group.baseUrl)
    const model = cleanText(group.model)
    const alreadyConfigured = Boolean(status?.[purpose]?.configured)
    if (!apiKey && !baseUrl && !model && !alreadyConfigured) continue
    payload[purpose] = {
      ...(apiKey ? { apiKey } : {}),
      baseUrl,
      model,
    }
  }
  return payload
}

export function hasAiSettingsPayload(payload) {
  return Boolean(payload && AI_SETTINGS_PURPOSES.some((purpose) => Object.prototype.hasOwnProperty.call(payload, purpose)))
}

/** 返回当前用途实际生效来源，用于弹窗内提示「我的配置 / 站点默认 / 未配置」。 */
export function describeEffectiveSource(status, purpose) {
  const group = status?.[purpose]
  if (group?.configured || group?.effectiveSource === 'user') {
    return { key: 'user', label: '我的配置' }
  }
  if (group?.effectiveSource === 'site' || status?.siteDefaults?.[purpose]) {
    return { key: 'site', label: '站点默认' }
  }
  return { key: 'none', label: '未配置' }
}
