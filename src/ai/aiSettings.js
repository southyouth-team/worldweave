// 用户自带 AI API Key 设置客户端与纯逻辑。
// 安全约束：API Key 只在弹窗输入框中短暂停留，不写入 localStorage/sessionStorage，也不打印到控制台。

export const AI_SETTINGS_PATH = '/me/ai-settings'
export const AI_SETTINGS_TEST_PATH = '/me/ai-settings/test'
export const AI_SETTINGS_PURPOSES = ['vision', 'image']

// 推荐优先接入 DeepSeek（OpenAI 兼容）；不写死只支持 DeepSeek，也不编造不确定的图像模型名。
export const DEEPSEEK_RECOMMENDED_BASE_URL = 'https://api.deepseek.com'
export const DEEPSEEK_RECOMMENDED_VISION_MODEL = 'deepseek-chat'
export const DEEPSEEK_RECOMMENDED_IMAGE_MODEL_HINT = '图像生成模型请填写 DeepSeek 控制台/文档当前提供的模型名（以控制台为准）'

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

  async function request(method, body, fallbackMessage, path = AI_SETTINGS_PATH) {
    const headers = { Accept: 'application/json' }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    // 开发环境沿用 X-Dev-User-Id 兼容层；生产环境由同源 Cookie 会话识别用户（credentials: include 保证开发跨端口也带上 Cookie）。
    if (typeof devUserId === 'string' && devUserId.trim()) {
      headers['X-Dev-User-Id'] = devUserId.trim()
    }
    let response
    try {
      response = await fetch(baseUrl.replace(/\/+$/, '') + path, {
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
    testConnection(payload) {
      return request('POST', payload, '测试连接失败', AI_SETTINGS_TEST_PATH)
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

/** 站点开关关闭时管理员仍可使用站点默认 API（后端 isAdmin 为服务端权威判断）。 */
export function isAdminSiteDefaultExempt(status) {
  return Boolean(status?.isAdmin === true && status?.aiDefaultApiEnabled === false)
}

/**
 * 返回弹窗内各用途的站点默认提示文案：
 * - 普通成员且开关关闭：保持原有「站点已关闭默认 AI API」提示；
 * - 管理员且开关关闭：站点 env 已配置时提示管理员不受限制、仍可用站点默认；未配置时提示未提供默认配置；
 * - 开关开启：按站点 env 是否配置该用途显示默认提示或未配置提示。
 */
export function describeAiSettingsHint(status, purpose, defaultHint = '') {
  if (!status) {
    return { key: 'default', text: defaultHint }
  }
  const siteDefaultAvailable = Boolean(
    status?.siteDefaults?.[purpose] || status?.[purpose]?.effectiveSource === 'site',
  )
  if (status.aiDefaultApiEnabled === false) {
    if (isAdminSiteDefaultExempt(status)) {
      if (siteDefaultAvailable) {
        return {
          key: 'admin-exempt',
          text: '站点已关闭普通成员的默认 AI API；管理员不受此限制，仍可使用站点默认配置。',
        }
      }
      return {
        key: 'unconfigured',
        text: '站点未提供该用途的默认配置，请填写你自己的凭证或联系管理员。',
      }
    }
    return {
      key: 'disabled',
      text: '站点已关闭默认 AI API，请填写你自己的 API Key、Base URL 和模型名。',
    }
  }
  if (!siteDefaultAvailable) {
    return {
      key: 'unconfigured',
      text: '站点未提供该用途的默认配置，请填写你自己的凭证或联系管理员。',
    }
  }
  return { key: 'default', text: defaultHint }
}

/**
 * 组装 POST /me/ai-settings/test 请求体（不修改表单、不保存配置）。
 * apiKey 仅在当前输入框有填写时提交；留空时后端会尝试使用已保存的该用途 Key。
 */
export function buildAiConnectionTestPayload(form, purpose) {
  const group = form?.[purpose] || {}
  const apiKey = cleanText(group.apiKey)
  return {
    purpose,
    ...(apiKey ? { apiKey } : {}),
    baseUrl: cleanText(group.baseUrl),
    model: cleanText(group.model),
  }
}

/** 当前表单是否具备测试条件：填写了 Key，或该用途已保存过配置（后端可用已保存 Key 测试）。 */
export function canTestAiConnection(form, status, purpose) {
  const typedKey = cleanText(form?.[purpose]?.apiKey)
  if (typedKey) return true
  return Boolean(status?.[purpose]?.configured)
}

/** 把测试链接口结果转换为界面展示中文文案；不包含 API Key。 */
export function formatAiConnectionTestResult(result) {
  if (!result || result.ok !== true) {
    const message = cleanText(result?.message)
    return {
      ok: false,
      text: message || '连接测试失败，请检查 API Key、Base URL 和模型名',
    }
  }
  const model = cleanText(result.model)
  const latency = Number(result.latencyMs)
  const details = []
  if (model) details.push('模型 ' + model)
  if (Number.isFinite(latency)) details.push('耗时 ' + Math.max(0, Math.round(latency)) + ' ms')
  const head = cleanText(result.message) || '连接成功'
  return {
    ok: true,
    text: details.length ? head + '（' + details.join('，') + '）' : head,
  }
}

/**
 * 填入 DeepSeek 推荐配置：两个分组都填 Base URL 示例，文本/视觉模型填 deepseek-chat；
 * 图像生成模型不写死不确定的模型名，保留用户已填值并提示以控制台为准。
 */
export function applyDeepSeekRecommendation(form) {
  for (const purpose of AI_SETTINGS_PURPOSES) {
    if (!form?.[purpose]) continue
    form[purpose].baseUrl = DEEPSEEK_RECOMMENDED_BASE_URL
  }
  if (form?.vision) {
    form.vision.model = DEEPSEEK_RECOMMENDED_VISION_MODEL
  }
  return '已填入 DeepSeek 推荐配置：Base URL 示例 ' + DEEPSEEK_RECOMMENDED_BASE_URL
    + '，文本模型示例 ' + DEEPSEEK_RECOMMENDED_VISION_MODEL
    + '；' + DEEPSEEK_RECOMMENDED_IMAGE_MODEL_HINT + '。请填写你自己的 DeepSeek API Key。'
}
