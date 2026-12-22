import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiSettingsService } from './ai-settings.service';
import {
  isSiteAiDefaultAvailable,
  ResolvedAiCredentials,
  resolveSiteAiCredentials,
  SiteCredentialResolveOptions,
} from './ai-credentials.site';
import type { AiCredentialPurpose } from './ai-settings.validation';

/**
 * 按当前请求用户解析 AI 凭证：
 * - 用户在「AI 设置」中为该用途保存了完整一组（key + baseUrl + model）时使用用户自己的；
 * - 否则回退到站点环境变量默认配置；image 与 vision 相互独立，
 *   只配置 vision 不会改变图像生成使用的凭证。
 */
@Injectable()
export class AiCredentialsService {
  constructor(
    private readonly config: ConfigService,
    private readonly settings: AiSettingsService,
  ) {}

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
    return resolveSiteAiCredentials(this.config, purpose, options);
  }

  isSiteDefaultAvailable(purpose: AiCredentialPurpose): boolean {
    return isSiteAiDefaultAvailable(this.config, purpose);
  }
}
