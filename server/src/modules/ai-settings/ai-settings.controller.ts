import { Body, Controller, Delete, Get, Put, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { DevIdentityGuard } from '../../common/dev-identity.guard';
import { AiSettingsService } from './ai-settings.service';

type AuthedRequest = Request & { user?: { id?: string } };

@ApiTags('me-ai-settings')
@Controller('me/ai-settings')
@UseGuards(DevIdentityGuard)
export class AiSettingsController {
  constructor(private readonly service: AiSettingsService) {}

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
}
