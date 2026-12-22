import { Injectable, Logger } from '@nestjs/common';
import { AiSettingsService } from './ai-settings.service';
import {
  AI_CREDENTIAL_PURPOSE_LABELS,
  AiCredentialPurpose,
  ParsedAiConnectionTestRequest,
  parseAiConnectionTestRequests,
} from './ai-settings.validation';

export const AI_CONNECTION_TEST_TIMEOUT_MS = 15000;

export type AiTestEndpointPath = 'chat/completions' | 'models';

export interface AiConnectionTestResult {
  ok: boolean;
  purpose: AiCredentialPurpose;
  model: string;
  baseUrl: string;
  latencyMs: number;
  message?: string;
}

export interface AiConnectionTestBatchResult {
  ok: boolean;
  results: Partial<Record<AiCredentialPurpose, AiConnectionTestResult>>;
}

export type AiConnectionTestResponse = AiConnectionTestResult | AiConnectionTestBatchResult;

interface ConnectionProbeResult {
  ok: boolean;
  message: string;
}

const MODEL_ERROR_PATTERN = new RegExp(
  [
    'model[_\\s-]*(?:not[_\\s-]*found|does[_\\s-]*not[_\\s-]*exist|not[_\\s-]*exist|unknown|invalid|unavailable)',
    'invalid[_\\s-]*model',
    'unknown[_\\s-]*model',
    'no such model',
    'model not exist',
    '模型[^。；;]{0,16}(?:不存在|无效|不支持|未知)',
    '未找到[^。；;]{0,10}模型',
  ].join('|'),
  'i',
);

/**
 * 规范化测试连接的请求地址，尽量与现有 AI 调用点 `baseUrl + '/chat/completions'` 的口径一致：
 * - 去首尾空白、末尾斜杠，以及误填的完整端点后缀（/chat/completions、/images/generations、/models），
 *   避免拼出重复的 /chat/completions；
 * - baseUrl 只有主机（没有路径）时补一次 /v1（如 DeepSeek / OpenAI 根地址），
 *   已带 /v1 或自定义前缀（如 /openai、/v1beta/openai）时不再追加，避免出现 /v1/v1。
 */
export function buildAiTestEndpoint(baseUrl: string, path: AiTestEndpointPath): string {
  let normalized = String(baseUrl || '').trim().replace(/\/+$/, '');
  normalized = normalized
    .replace(/\/(?:chat\/completions|images\/generations|models)$/i, '')
    .replace(/\/+$/, '')
    .replace(/\/v1(\/v1)+$/i, '/v1');
  try {
    const parsed = new URL(normalized);
    if (!parsed.pathname.replace(/\/+$/, '')) {
      return normalized + '/v1/' + path;
    }
  } catch {
    // 理论上 baseUrl 已经过 normalizeBaseUrl 校验；此处保持字符串拼接兜底。
  }
  return normalized + '/' + path;
}

/** 对服务商返回内容做脱敏：绝不回显用户 API Key、Bearer 令牌或控制字符。 */
export function sanitizeProviderDetail(raw: unknown, apiKey?: string | null): string {
  let text = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const secrets: string[] = [];
  if (typeof apiKey === 'string' && apiKey) {
    secrets.push(apiKey);
    try {
      secrets.push(encodeURIComponent(apiKey));
    } catch {
      // ignore
    }
  }
  for (const secret of secrets) {
    if (!secret) continue;
    text = text.split(secret).join('***');
  }
  text = text.replace(/Bearer\s+[^\s"']+/gi, 'Bearer ***');
  text = text.replace(/\b(?:sk|ak|api[-_]?key)[-_][A-Za-z0-9._-]{6,}\b/gi, '***');
  return text.slice(0, 200);
}

function isTimeoutError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { name?: unknown; code?: unknown; message?: unknown };
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return true;
  if (err.code === 'ETIMEDOUT' || err.code === 'UND_ERR_CONNECT_TIMEOUT' || err.code === 'UND_ERR_HEADERS_TIMEOUT') {
    return true;
  }
  return typeof err.message === 'string' && /timeout|timed out|aborted|超时/i.test(err.message);
}

function extractProviderMessage(raw: string): string {
  try {
    const parsed = JSON.parse(raw);
    const candidates = [
      parsed?.error?.code,
      typeof parsed?.error === 'string' ? parsed.error : parsed?.error?.message,
      parsed?.message,
    ].filter((value): value is string => typeof value === 'string' && Boolean(value.trim()));
    if (candidates.length) return candidates.join(' ');
  } catch {
    // 非 JSON 响应按原始文本处理
  }
  return raw;
}

async function readProviderErrorDetail(response: Response, apiKey: string): Promise<string> {
  let raw = '';
  try {
    raw = await response.text();
  } catch {
    return '';
  }
  return sanitizeProviderDetail(extractProviderMessage(raw), apiKey);
}

function extractModelIds(payload: unknown): string[] | null {
  let items: unknown;
  if (Array.isArray(payload)) {
    items = payload;
  } else if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    if (Array.isArray(record.data)) items = record.data;
    else if (Array.isArray(record.models)) items = record.models;
  }
  if (!Array.isArray(items)) return null;
  const ids: string[] = [];
  for (const item of items) {
    let id = '';
    if (typeof item === 'string') id = item;
    else if (item && typeof item === 'object') {
      const entry = item as Record<string, unknown>;
      if (typeof entry.id === 'string') id = entry.id;
      else if (typeof entry.name === 'string') id = entry.name;
    }
    const trimmed = id.trim().replace(/^models\//, '');
    if (trimmed) ids.push(trimmed);
  }
  return ids;
}

function normalizeModelForCompare(model: string): string {
  return model.trim().replace(/^models\//, '');
}

/**
 * 「测试连接」轻量探针，不保存任何配置、不生成图片：
 * - vision：POST {apiRoot}/chat/completions，max_tokens=1、stream=false；
 * - image：GET {apiRoot}/models 校验 Key 与 Base URL，并在返回模型列表时核对模型名是否存在。
 * 所有响应、错误和日志都不包含 API Key；请求直接使用当前表单值或服务端解密后的已保存 Key。
 */
@Injectable()
export class AiConnectionTestService {
  private readonly logger = new Logger(AiConnectionTestService.name);

  constructor(private readonly settings: AiSettingsService) {}

  async testForUser(userId: unknown, body: unknown): Promise<AiConnectionTestResponse> {
    const requests = parseAiConnectionTestRequests(body);
    const results = await Promise.all(requests.map((request) => this.testOne(userId, request)));
    if (results.length === 1) return results[0];
    const byPurpose: Partial<Record<AiCredentialPurpose, AiConnectionTestResult>> = {};
    for (const result of results) byPurpose[result.purpose] = result;
    return { ok: results.every((result) => result.ok), results: byPurpose };
  }

  private async testOne(userId: unknown, request: ParsedAiConnectionTestRequest): Promise<AiConnectionTestResult> {
    const { purpose, baseUrl, model } = request;
    const label = AI_CREDENTIAL_PURPOSE_LABELS[purpose];
    let apiKey = request.apiKey;
    if (!apiKey && typeof userId === 'string' && userId.trim()) {
      try {
        apiKey = await this.settings.getDecryptedApiKey(userId.trim(), purpose);
      } catch {
        apiKey = null;
      }
    }
    if (!apiKey) {
      return {
        ok: false,
        purpose,
        model,
        baseUrl,
        latencyMs: 0,
        message: '请先填写 API Key（当前账号尚未保存有效的' + label + ' API Key）',
      };
    }
    const startedAt = Date.now();
    let probe: ConnectionProbeResult;
    try {
      probe = purpose === 'vision'
        ? await this.testVision(apiKey, baseUrl, model)
        : await this.testImage(apiKey, baseUrl, model);
    } catch {
      // 理论上两个探针内部已捕获网络/解析错误；兜底也绝不向客户端暴露底层详情。
      probe = { ok: false, message: '连接测试失败，请检查 Base URL、模型名与 API Key 是否正确' };
    }
    const latencyMs = Math.max(0, Date.now() - startedAt);
    if (!probe.ok) {
      this.logger.warn('AI 连接测试未通过（purpose=' + purpose + '，耗时 ' + latencyMs + ' ms）');
    }
    return {
      ok: probe.ok,
      purpose,
      model,
      baseUrl,
      latencyMs,
      message: probe.message,
    };
  }

  private describeRequestFailure(error: unknown, purpose: AiCredentialPurpose): ConnectionProbeResult {
    if (isTimeoutError(error)) {
      this.logger.warn('AI 连接测试超时（purpose=' + purpose + '，' + Math.round(AI_CONNECTION_TEST_TIMEOUT_MS / 1000) + ' 秒）');
      return {
        ok: false,
        message: '连接超时（' + Math.round(AI_CONNECTION_TEST_TIMEOUT_MS / 1000) + ' 秒内未响应），请检查 Base URL 是否可访问、网络是否通畅',
      };
    }
    this.logger.warn('AI 连接测试网络请求失败（purpose=' + purpose + '）');
    return { ok: false, message: '无法连接 Base URL，请检查地址是否正确且服务可访问' };
  }

  private describeHttpFailure(status: number, detail: string): ConnectionProbeResult {
    if (status === 401 || status === 403) {
      return { ok: false, message: 'API Key 无效或无权限（HTTP ' + status + '），请检查 API Key 是否正确' };
    }
    if (status === 404) {
      return { ok: false, message: 'Base URL 或模型名不存在（HTTP 404），请检查 Base URL 地址和模型名是否正确' };
    }
    if (status === 400 && MODEL_ERROR_PATTERN.test(detail)) {
      return { ok: false, message: '模型名不存在或不可用（HTTP 400），请检查模型名是否正确' };
    }
    if (status === 400) {
      return {
        ok: false,
        message: detail
          ? '请求参数有误（HTTP 400）：' + detail
          : '请求参数有误（HTTP 400），请检查模型名与 Base URL',
      };
    }
    if (status === 402) {
      return { ok: false, message: '账户余额不足或未开通服务（HTTP 402），请检查服务商账户状态' };
    }
    if (status === 429) {
      return { ok: false, message: '请求过于频繁或额度不足（HTTP 429），请稍后再试或检查账户额度' };
    }
    if (status >= 500) {
      return { ok: false, message: 'AI 服务暂时不可用（HTTP ' + status + '），请稍后重试或检查服务状态' };
    }
    return {
      ok: false,
      message: 'AI 服务返回 HTTP ' + status + '，请检查 Base URL、模型名和 API Key'
        + (detail ? '：' + detail : ''),
    };
  }

  private async testVision(apiKey: string, baseUrl: string, model: string): Promise<ConnectionProbeResult> {
    const endpoint = buildAiTestEndpoint(baseUrl, 'chat/completions');
    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(AI_CONNECTION_TEST_TIMEOUT_MS),
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: 'ping' }],
          max_tokens: 1,
          stream: false,
        }),
      });
    } catch (error) {
      return this.describeRequestFailure(error, 'vision');
    }
    if (!response.ok) {
      const detail = await readProviderErrorDetail(response, apiKey);
      return this.describeHttpFailure(response.status, detail);
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return { ok: false, message: 'Base URL 返回内容不是有效的 JSON，请检查地址是否为 OpenAI 兼容 API 根路径' };
    }
    if (!payload || typeof payload !== 'object') {
      return { ok: false, message: 'Base URL 返回内容不是有效的 OpenAI 兼容响应，请检查地址是否正确' };
    }
    const errorField = (payload as Record<string, unknown>).error;
    if (errorField) {
      const raw = typeof errorField === 'string'
        ? errorField
        : (errorField as { message?: unknown })?.message ?? JSON.stringify(errorField);
      return {
        ok: false,
        message: 'AI 服务返回错误：' + sanitizeProviderDetail(raw, apiKey),
      };
    }
    return { ok: true, message: '连接成功，模型可用' };
  }

  private async testImage(apiKey: string, baseUrl: string, model: string): Promise<ConnectionProbeResult> {
    const endpoint = buildAiTestEndpoint(baseUrl, 'models');
    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'GET',
        headers: {
          Authorization: 'Bearer ' + apiKey,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(AI_CONNECTION_TEST_TIMEOUT_MS),
      });
    } catch (error) {
      return this.describeRequestFailure(error, 'image');
    }
    if (!response.ok) {
      if (response.status === 404 || response.status === 405 || response.status === 501) {
        return {
          ok: false,
          message: '该服务未提供 /models 接口（HTTP ' + response.status
            + '），无法验证 API Key 与 Base URL；请确认 Base URL 指向 OpenAI 兼容 API 地址',
        };
      }
      const detail = await readProviderErrorDetail(response, apiKey);
      return this.describeHttpFailure(response.status, detail);
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return { ok: false, message: 'Base URL 返回内容不是有效的 JSON，无法读取模型列表，请检查地址是否为 OpenAI 兼容 API' };
    }
    const ids = extractModelIds(payload);
    if (ids === null) {
      return { ok: false, message: '服务返回内容不是标准模型列表，无法确认模型名；请检查 Base URL 是否为 OpenAI 兼容 API' };
    }
    if (!ids.length) {
      return { ok: false, message: '连接成功，但服务未返回可用的模型列表，无法确认模型名是否正确' };
    }
    const target = normalizeModelForCompare(model);
    if (!ids.some((id) => normalizeModelForCompare(id) === target)) {
      return {
        ok: false,
        message: '连接成功，但模型列表中未找到模型「' + model + '」，请检查模型名是否正确（模型名以服务商控制台为准）',
      };
    }
    return { ok: true, message: '连接成功，API Key、Base URL 与模型名可用' };
  }
}
