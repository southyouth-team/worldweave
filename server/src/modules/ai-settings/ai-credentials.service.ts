import { Injectable, Optional, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SiteSettingsService } from '../site-settings/site-settings.service';
import { AiSettingsService } from './ai-settings.service';
import {
  AI_DEFAULT_API_DISABLED_MESSAGE,
  isSiteAiDefaultAvailable,
  ResolvedAiCredentials,
  resolveSiteAiCredentials,
  SiteCredentialResolveOptions,
} from './ai-credentials.site';
import type { AiCredentialPurpose } from './ai-settings.validation';

/**
 * 按当前请求用户解析 AI 凭证：
 * - 用户在「AI 设置」中为该用途保存了完整一组（key + baseUrl + model）时使用用户自己的；
 * - 否则回退到站点环境变量默认配置（受管理后台「允许成员使用站点默认 AI API」开关约束，
 *   关闭时拒绝回退并返回明确的 503 提示）；image 与 vision 相互独立，
 *   只配置 vision 不会改变图像生成使用的凭证。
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

  async resolve(
    purpose: AiCredentialPurpose,
    userId?: string | null,
    options: SiteCredentialResolveOptions = {},
  ): Promise<ResolvedAiCredentials> {
    if (typeof userId === 'string' && userId.trim()) {
      const group = await this.settings.getDecryptedGroup(userId.trim(), purpose);
      if (group) {
        return { ...group, source: 'user' };
      }
    }
    if (!(await this.isSiteDefaultApiEnabled())) {
      throw new ServiceUnavailableException(AI_DEFAULT_API_DISABLED_MESSAGE);
    }
    return resolveSiteAiCredentials(this.config, purpose, options);
  }

  async isSiteDefaultAvailable(purpose: AiCredentialPurpose): Promise<boolean> {
    if (!(await this.isSiteDefaultApiEnabled())) return false;
    return isSiteAiDefaultAvailable(this.config, purpose);
  }
}
