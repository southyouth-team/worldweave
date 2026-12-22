import { BadRequestException } from '@nestjs/common';

export const AI_SETTINGS_LIMITS = {
  apiKeyMaxLength: 4096,
  baseUrlMaxLength: 500,
  modelMaxLength: 200,
} as const;

export type AiCredentialPurpose = 'vision' | 'image';

export const AI_CREDENTIAL_PURPOSES: readonly AiCredentialPurpose[] = ['vision', 'image'];

export const AI_CREDENTIAL_PURPOSE_LABELS: Record<AiCredentialPurpose, string> = {
  vision: '文本/视觉模型',
  image: '图像生成模型',
};

const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const WHITESPACE_PATTERN = /\s/;
const ALLOWED_GROUP_FIELDS = new Set(['apiKey', 'baseUrl', 'model']);
const ALLOWED_TOP_FIELDS = new Set<string>(AI_CREDENTIAL_PURPOSES);

export type AiSettingsGroupPatch =
  | { kind: 'clear' }
  | { kind: 'set'; apiKey: string | null; baseUrl: string; model: string };

export interface ParsedAiSettingsUpdate {
  vision?: AiSettingsGroupPatch;
  image?: AiSettingsGroupPatch;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** 校验并规范化 Base URL：去首尾空白和末尾斜杠，必须是 http/https 绝对地址。 */
export function normalizeBaseUrl(input: unknown, label = 'Base URL'): string {
  if (typeof input !== 'string') {
    throw new BadRequestException(label + ' 必须是字符串');
  }
  if (CONTROL_CHAR_PATTERN.test(input)) {
    throw new BadRequestException(label + ' 不能包含空白或控制字符');
  }
  const trimmed = input.trim();
  if (!trimmed) {
    throw new BadRequestException('请填写 ' + label);
  }
  if (trimmed.length > AI_SETTINGS_LIMITS.baseUrlMaxLength) {
    throw new BadRequestException(label + ' 不能超过 ' + AI_SETTINGS_LIMITS.baseUrlMaxLength + ' 个字符');
  }
  if (CONTROL_CHAR_PATTERN.test(trimmed) || WHITESPACE_PATTERN.test(trimmed)) {
    throw new BadRequestException(label + ' 不能包含空白或控制字符');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new BadRequestException(label + ' 不是合法的 URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new BadRequestException(label + ' 仅支持 http:// 或 https:// 地址');
  }
  if (parsed.username || parsed.password) {
    throw new BadRequestException(label + ' 不能包含用户名或密码');
  }
  if (parsed.search || parsed.hash) {
    throw new BadRequestException(label + ' 不能包含查询参数或锚点');
  }
  return trimmed.replace(/\/+$/, '');
}

/** 校验模型名：去首尾空白，非空且限长，拒绝控制字符。 */
export function normalizeModelName(input: unknown): string {
  if (typeof input !== 'string') {
    throw new BadRequestException('模型名必须是字符串');
  }
  if (CONTROL_CHAR_PATTERN.test(input)) {
    throw new BadRequestException('模型名不能包含控制字符');
  }
  const trimmed = input.trim();
  if (!trimmed) {
    throw new BadRequestException('请填写模型名');
  }
  if (trimmed.length > AI_SETTINGS_LIMITS.modelMaxLength) {
    throw new BadRequestException('模型名不能超过 ' + AI_SETTINGS_LIMITS.modelMaxLength + ' 个字符');
  }
  if (CONTROL_CHAR_PATTERN.test(trimmed)) {
    throw new BadRequestException('模型名不能包含控制字符');
  }
  return trimmed;
}

/** 校验 API Key：去首尾空白，非空且限长，拒绝空白/控制字符（避免请求头注入）。 */
export function normalizeApiKey(input: unknown): string {
  if (typeof input !== 'string') {
    throw new BadRequestException('API Key 必须是字符串');
  }
  if (CONTROL_CHAR_PATTERN.test(input)) {
    throw new BadRequestException('API Key 不能包含空白或控制字符');
  }
  const trimmed = input.trim();
  if (!trimmed) {
    throw new BadRequestException('API Key 不能为空');
  }
  if (trimmed.length > AI_SETTINGS_LIMITS.apiKeyMaxLength) {
    throw new BadRequestException('API Key 不能超过 ' + AI_SETTINGS_LIMITS.apiKeyMaxLength + ' 个字符');
  }
  if (CONTROL_CHAR_PATTERN.test(trimmed) || WHITESPACE_PATTERN.test(trimmed)) {
    throw new BadRequestException('API Key 不能包含空白或控制字符');
  }
  return trimmed;
}

function parseGroupPatch(purpose: AiCredentialPurpose, raw: unknown): AiSettingsGroupPatch {
  const label = AI_CREDENTIAL_PURPOSE_LABELS[purpose];
  if (raw === null) return { kind: 'clear' };
  if (!isPlainObject(raw)) {
    throw new BadRequestException(label + ' 配置必须是对象或 null');
  }
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_GROUP_FIELDS.has(key)) {
      throw new BadRequestException(label + ' 配置包含不支持的字段：' + key);
    }
  }
  const baseUrl = normalizeBaseUrl(raw.baseUrl, label + ' Base URL');
  const model = normalizeModelName(raw.model);
  let apiKey: string | null = null;
  if (raw.apiKey !== undefined && raw.apiKey !== null) {
    if (typeof raw.apiKey !== 'string') {
      throw new BadRequestException('API Key 必须是字符串');
    }
    if (raw.apiKey.trim()) {
      apiKey = normalizeApiKey(raw.apiKey);
    }
  }
  return { kind: 'set', apiKey, baseUrl, model };
}

/**
 * 解析 PUT /me/ai-settings 请求体。
 * - 只允许 vision / image 两组；
 * - 组值为 null 表示清除该组；
 * - 组内 apiKey 省略、null 或空白字符串表示保留已保存的 key（由服务层判断是否已配置）。
 * 错误信息只描述字段问题，不回显 key 内容。
 */
export function parseAiSettingsUpdate(body: unknown): ParsedAiSettingsUpdate {
  if (!isPlainObject(body)) {
    throw new BadRequestException('请求体必须是 JSON 对象');
  }
  for (const key of Object.keys(body)) {
    if (!ALLOWED_TOP_FIELDS.has(key)) {
      throw new BadRequestException('不支持的字段：' + key);
    }
  }
  const result: ParsedAiSettingsUpdate = {};
  let hasAny = false;
  for (const purpose of AI_CREDENTIAL_PURPOSES) {
    if (!Object.prototype.hasOwnProperty.call(body, purpose)) continue;
    if (body[purpose] === undefined) continue;
    result[purpose] = parseGroupPatch(purpose, body[purpose]);
    hasAny = true;
  }
  if (!hasAny) {
    throw new BadRequestException('请至少提供 vision 或 image 配置');
  }
  return result;
}

export interface ParsedAiConnectionTestRequest {
  purpose: AiCredentialPurpose;
  apiKey: string | null;
  baseUrl: string;
  model: string;
}

const ALLOWED_CONNECTION_TEST_SINGLE_FIELDS = new Set(['purpose', 'apiKey', 'baseUrl', 'model']);

function parseOptionalTestApiKey(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') {
    throw new BadRequestException('API Key 必须是字符串');
  }
  if (!raw.trim()) return null;
  return normalizeApiKey(raw);
}

function parseConnectionTestGroup(purpose: AiCredentialPurpose, raw: unknown): ParsedAiConnectionTestRequest {
  const label = AI_CREDENTIAL_PURPOSE_LABELS[purpose];
  if (!isPlainObject(raw)) {
    throw new BadRequestException(label + ' 配置必须是对象');
  }
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_GROUP_FIELDS.has(key)) {
      throw new BadRequestException(label + ' 配置包含不支持的字段：' + key);
    }
  }
  return {
    purpose,
    apiKey: parseOptionalTestApiKey(raw.apiKey),
    baseUrl: normalizeBaseUrl(raw.baseUrl, label + ' Base URL'),
    model: normalizeModelName(raw.model),
  };
}

/**
 * 解析 POST /me/ai-settings/test 请求体，支持两种等效结构：
 * 1. 单用途：{ purpose: 'vision' | 'image', apiKey?, baseUrl, model }；
 * 2. 按用途分组（与 PUT /me/ai-settings 一致，可单独或同时）：{ vision?: { apiKey?, baseUrl, model }, image?: { ... } }。
 * apiKey 省略、null 或空白字符串表示由服务端尝试使用当前用户已保存的该用途 Key。
 * 校验规则与保存接口一致，错误信息不回显 key 内容。
 */
export function parseAiConnectionTestRequests(body: unknown): ParsedAiConnectionTestRequest[] {
  if (!isPlainObject(body)) {
    throw new BadRequestException('请求体必须是 JSON 对象');
  }
  const keys = Object.keys(body);
  const hasPurpose = Object.prototype.hasOwnProperty.call(body, 'purpose');
  const hasGroup = keys.some((key) => ALLOWED_TOP_FIELDS.has(key));
  if (hasPurpose && hasGroup) {
    throw new BadRequestException('不能同时使用 purpose 与 vision/image 两种请求结构');
  }
  if (hasPurpose) {
    for (const key of keys) {
      if (!ALLOWED_CONNECTION_TEST_SINGLE_FIELDS.has(key)) {
        throw new BadRequestException('不支持的字段：' + key);
      }
    }
    const purpose = body.purpose;
    if (purpose !== 'vision' && purpose !== 'image') {
      throw new BadRequestException('purpose 必须是 vision 或 image');
    }
    const label = AI_CREDENTIAL_PURPOSE_LABELS[purpose];
    return [{
      purpose,
      apiKey: parseOptionalTestApiKey(body.apiKey),
      baseUrl: normalizeBaseUrl(body.baseUrl, label + ' Base URL'),
      model: normalizeModelName(body.model),
    }];
  }
  for (const key of keys) {
    if (!ALLOWED_TOP_FIELDS.has(key)) {
      throw new BadRequestException('不支持的字段：' + key);
    }
  }
  const requests: ParsedAiConnectionTestRequest[] = [];
  for (const purpose of AI_CREDENTIAL_PURPOSES) {
    if (!Object.prototype.hasOwnProperty.call(body, purpose) || body[purpose] === undefined) continue;
    requests.push(parseConnectionTestGroup(purpose, body[purpose]));
  }
  if (!requests.length) {
    throw new BadRequestException('请提供 purpose 或至少 vision / image 其中一项配置');
  }
  return requests;
}
