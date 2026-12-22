import { Injectable, Optional, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SiteSettingsService } from '../site-settings/site-settings.service';
import { AiSettingsService } from './ai-settings.service';
import {
  AI_DEFAULT_API_DISABLED_MESSAGE,
  AiUserRole,
  isSiteAiDefaultAvailable,
  normalizeAiUserRole,
  ResolvedAiCredentials,
  resolveSiteAiCredentials,
  SiteCredentialResolveOptions,
} from './ai-credentials.site';
import type { AiCredentialPurpose } from './ai-settings.validation';

export interface AiCredentialResolveOptions extends SiteCredentialResolveOptions {
  /**
   * 服务端已认证的登录用户角色（只能来自 request.user.role 等可信来源，
   * 绝不能取自请求体/请求头中客户端自报的 role）；缺省时按 userId 查询 app_user 真实角色。
   */
  role?: AiUserRole | null;
}

/**
 * 按当前请求用户解析 AI 凭证：
 * - 用户在「AI 设置」中为该用途保存了完整一组（key + baseUrl + model）时使用用户自己的；
 * - 否则回退到站点环境变量默认配置。管理后台「允许成员使用站点默认 AI API」开关只约束普通成员：
 *   关闭时普通成员被拒绝回退并返回明确的 503 提示；管理员无论开关是否关闭都可以回退站点默认配置。
 *   image 与 vision 相互独立，只配置 vision 不会改变图像生成使用的凭证。
 */
@Injectable()
export class AiCredentialsService {
  constructor(
    private readonly config: ConfigService,
    private readonly settings: AiSettingsService,
    @Optional() private readonly siteSettings?: SiteSettingsService,
  ) {}

  private async isSiteDefaultApiEnabled(): Promise<boolean> {
    if (!this.siteSettings) return true;
    try {
      const { settings } = await this.siteSettings.load();
      return settings.aiDefaultApiEnabled !== false;
    } catch {
      // 读取站点设置失败时保持既有行为（允许站点默认），与 SiteSettingsService.load 的兜底一致。
      return true;
    }
  }

  /** 服务端权威判断用户是否为管理员；角色未知或查询失败时一律按非管理员处理。 */
  private async isAdminUser(userId?: string | null, role?: AiUserRole | null): Promise<boolean> {
    const normalizedRole = normalizeAiUserRole(role);
    if (normalizedRole === 'admin') return true;
    if (normalizedRole === 'member') return false;
    if (typeof userId !== 'string' || !userId.trim()) return false;
    try {
      const resolved = await this.settings.getUserRole?.(userId.trim());
      return resolved === 'admin';
    } catch {
      return false;
    }
  }

  private async canUseSiteDefaultApi(userId?: string | null, role?: AiUserRole | null): Promise<boolean> {
    if (await this.isSiteDefaultApiEnabled()) return true;
    return this.isAdminUser(userId, role);
  }

  async resolve(
    purpose: AiCredentialPurpose,
    userId?: string | null,
    options: AiCredentialResolveOptions = {},
  ): Promise<ResolvedAiCredentials> {
    if (typeof userId === 'string' && userId.trim()) {
      const group = await this.settings.getDecryptedGroup(userId.trim(), purpose);
      if (group) {
        return { ...group, source: 'user' };
      }
    }
    if (!(await this.canUseSiteDefaultApi(userId, options.role))) {
      throw new ServiceUnavailableException(AI_DEFAULT_API_DISABLED_MESSAGE);
    }
    return resolveSiteAiCredentials(this.config, purpose, options);
  }

  async isSiteDefaultAvailable(
    purpose: AiCredentialPurpose,
    userId?: string | null,
    options: AiCredentialResolveOptions = {},
  ): Promise<boolean> {
    if (!(await this.canUseSiteDefaultApi(userId, options.role))) return false;
    return isSiteAiDefaultAvailable(this.config, purpose);
  }
}
