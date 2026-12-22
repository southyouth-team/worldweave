import type { AiCredentialPurpose } from './ai-settings.validation';
import type { ConfigReader } from './ai-settings.crypto';

export const DEFAULT_AI_BASE_URL = 'https://api.openai.com/v1';
export const DEFAULT_IMAGE_MODEL = 'gpt-image-2';

export type AiUserRole = 'admin' | 'member';

/** 规范化用户角色；任何未知/伪造值都返回 null（按非管理员处理）。 */
export function normalizeAiUserRole(value: unknown): AiUserRole | null {
  return value === 'admin' || value === 'member' ? value : null;
}

/** 站点关闭默认 AI API 时返回给未配置个人凭证用户的统一提示。 */
export const AI_DEFAULT_API_DISABLED_MESSAGE =
  '站点已关闭默认 AI API，请在「AI 设置」中填写自己的 API Key、Base URL 和模型名';

export interface ResolvedAiCredentials {
  apiKey: string;
  baseUrl: string;
  model: string;
  source: 'user' | 'site';
}

export interface SiteCredentialResolveOptions {
  /**
   * 全局场景助手历史行为：视觉模型缺省时还会回退复用 IMAGE_API_KEY / IMAGE_API_BASE_URL。
   * 其他视觉调用点保持原有 VISION_* 读取方式。
   */
  allowImageEnvFallback?: boolean;
}

function read(config: Pick<ConfigReader, 'get'>, key: string): string {
  const value = config.get<unknown>(key);
  return typeof value === 'string' ? value : '';
}

function trimTrailingSlashes(value: string): string {
  return value.replace(/\/+$/, '');
}

/**
 * 站点默认 AI 凭证（来自服务端环境变量），与历史读取逻辑保持一致。
 * 返回空字符串表示对应字段未配置，调用方继续使用现有中文报错文案。
 */
export function resolveSiteAiCredentials(
  config: Pick<ConfigReader, 'get'>,
  purpose: AiCredentialPurpose,
  options: SiteCredentialResolveOptions = {},
): ResolvedAiCredentials {
  if (purpose === 'image') {
    // 图片生成优先独立配置；未单独配置时复用视觉服务的鉴权和 Base URL。
    // 图像模型默认 gpt-image-2，不跟随 VISION_MODEL。
    const apiKey = read(config, 'IMAGE_API_KEY') || read(config, 'VISION_API_KEY');
    const baseUrl = trimTrailingSlashes(
      read(config, 'IMAGE_API_BASE_URL') || read(config, 'VISION_API_BASE_URL') || DEFAULT_AI_BASE_URL,
    );
    const model = read(config, 'IMAGE_MODEL') || DEFAULT_IMAGE_MODEL;
    return { apiKey, baseUrl, model, source: 'site' };
  }
  if (options.allowImageEnvFallback) {
    const apiKey = read(config, 'VISION_API_KEY') || read(config, 'IMAGE_API_KEY');
    const baseUrl = trimTrailingSlashes(
      read(config, 'VISION_API_BASE_URL') || read(config, 'IMAGE_API_BASE_URL') || DEFAULT_AI_BASE_URL,
    );
    const model = read(config, 'VISION_MODEL');
    return { apiKey, baseUrl, model, source: 'site' };
  }
  const apiKey = read(config, 'VISION_API_KEY');
  const baseUrl = trimTrailingSlashes(read(config, 'VISION_API_BASE_URL') || DEFAULT_AI_BASE_URL);
  const model = read(config, 'VISION_MODEL');
  return { apiKey, baseUrl, model, source: 'site' };
}

/** 站点是否为该用途提供了可用的默认配置（供 GET 状态接口和前端提示使用）。 */
export function isSiteAiDefaultAvailable(
  config: Pick<ConfigReader, 'get'>,
  purpose: AiCredentialPurpose,
): boolean {
  if (purpose === 'image') {
    return Boolean(read(config, 'IMAGE_API_KEY') || read(config, 'VISION_API_KEY'));
  }
  return Boolean(read(config, 'VISION_API_KEY') && read(config, 'VISION_MODEL'));
}
