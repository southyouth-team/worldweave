import { Body, Controller, Delete, Get, HttpCode, Post, Put, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { DevIdentityGuard } from '../../common/dev-identity.guard';
import { AiConnectionTestService } from './ai-connection-test.service';
import { AiSettingsService } from './ai-settings.service';

type AuthedRequest = Request & { user?: { id?: string } };

@ApiTags('me-ai-settings')
@Controller('me/ai-settings')
@UseGuards(DevIdentityGuard)
export class AiSettingsController {
  constructor(
    private readonly service: AiSettingsService,
    private readonly connectionTest: AiConnectionTestService,
  ) {}

  @Get()
  @ApiOperation({ summary: '读取当前用户的 AI 凭证配置状态（仅掩码，不回显明文）' })
  get(@Req() request: AuthedRequest) {
    return this.service.getStatus(request.user?.id);
  }

  @Put()
  @ApiOperation({ summary: '保存或更新当前用户的 AI 凭证配置（按 vision / image 分组）' })
  save(@Req() request: AuthedRequest, @Body() body: unknown) {
    return this.service.update(request.user?.id, body);
  }

  @Delete()
  @ApiOperation({ summary: '清除当前用户的全部 AI 凭证配置，回退站点默认' })
  clear(@Req() request: AuthedRequest) {
    return this.service.clear(request.user?.id);
  }

  @Post('test')
  @HttpCode(200)
  @ApiOperation({
    summary: '测试 AI API 连接（不保存配置、不生成图片、不回显 API Key）',
    description:
      '请求体支持 { purpose: "vision" | "image", apiKey?, baseUrl, model } '
      + '或 { vision?: { apiKey?, baseUrl, model }, image?: { ... } }（可单独或同时）；'
      + 'apiKey 留空时使用当前账号已保存的该用途 Key。',
  })
  testConnection(@Req() request: AuthedRequest, @Body() body: unknown) {
    return this.connectionTest.testForUser(request.user?.id, body);
  }
}
