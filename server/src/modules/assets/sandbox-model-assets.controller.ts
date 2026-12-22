import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { DevIdentityGuard } from '../../common/dev-identity.guard';
import { SandboxModelAssetsService } from './sandbox-model-assets.service';

@ApiTags('sandbox-model-assets')
@Controller('assets/sandbox-model-assets')
export class SandboxModelAssetsController {
  constructor(private readonly service: SandboxModelAssetsService) {}

  @Post()
  @UseGuards(DevIdentityGuard)
  @ApiOperation({ summary: '写入一份不可变的沙盒模型资产（内容相同自动去重）' })
  create(@Body() input: Record<string, unknown>) {
    return this.service.create(input);
  }

  @Post('batch')
  @ApiOperation({ summary: '按 assetId 批量读取模型资产（公开只读，含完整载荷）' })
  async batch(
    @Body() input: { ids?: unknown },
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.service.getMany(input?.ids);
    res.setHeader('Cache-Control', 'public, max-age=300');
    return result;
  }

  @Get()
  @ApiOperation({ summary: '列出公开模型资产元数据（不含完整载荷）' })
  async list(
    @Query('type') type: string | undefined,
    @Query('limit') limit: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.service.list({ assetType: type, limit: limit ? Number(limit) : undefined });
    res.setHeader('Cache-Control', 'public, max-age=60');
    return result;
  }

  @Get(':assetId')
  @ApiOperation({ summary: '读取单个模型资产（公开只读，内容寻址不可变）' })
  async get(
    @Param('assetId') assetId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const asset = await this.service.get(assetId);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('ETag', '"' + asset.hash + '"');
    return { asset };
  }
}
