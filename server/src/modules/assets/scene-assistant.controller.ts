import { Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { SessionAuthGuard } from '../auth/session-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { SceneAssistantService } from './scene-assistant.service';

type AuthedRequest = Request & { user?: { id?: string } };

@ApiTags('admin')
@Controller('admin/scene-assistant')
@UseGuards(SessionAuthGuard, RolesGuard)
@Roles('admin')
export class SceneAssistantController {
  constructor(private readonly service: SceneAssistantService) {}

  @Post('plan')
  @ApiOperation({ summary: '管理员全局场景 AI 助手：分析场景对象并生成待确认的批量编辑计划' })
  createPlan(@Req() request: AuthedRequest, @Body() body: unknown) {
    return this.service.createPlan(body, request.user?.id);
  }

  @Post('execute')
  @ApiOperation({ summary: '管理员确认后执行单个全局 AI 模型编辑操作' })
  executeOperation(@Req() request: AuthedRequest, @Body() body: unknown) {
    return this.service.executeOperation(body, request.user?.id);
  }
}
