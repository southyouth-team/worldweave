import {
  BadRequestException,
  Controller,
  Get,
  Param,
  Post,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { createReadStream } from 'node:fs';
import { DevIdentityGuard } from '../../common/dev-identity.guard';
import type { UploadedAsset } from './assets.service';
import {
  SANDBOX_GLB_CONTENT_TYPE,
  SANDBOX_GLB_MAX_BYTES,
  SandboxGlbService,
} from './sandbox-glb.service';

@ApiTags('assets')
@Controller('assets/sandbox-glb')
export class SandboxGlbController {
  constructor(private readonly service: SandboxGlbService) {}

  @Post()
  @UseGuards(DevIdentityGuard)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: '上传自包含 GLB 沙盒场景模型（单文件上限 30 MB）' })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: SANDBOX_GLB_MAX_BYTES, files: 1 } }))
  upload(
    @Req() req: Request & { user?: { id: string } },
    @UploadedFile() file?: UploadedAsset,
  ) {
    if (!file) throw new BadRequestException('请上传 GLB 文件，字段名为 file');
    return this.service.upload(String(req.user?.id || ''), file);
  }

  @Get(':assetId/content')
  @ApiOperation({ summary: '读取已上传的 GLB 沙盒场景模型（公开只读，首页访客可加载）' })
  async getContent(
    @Param('assetId') assetId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const asset = await this.service.getContent(assetId);
    response.setHeader('Content-Type', SANDBOX_GLB_CONTENT_TYPE);
    response.setHeader('Content-Length', String(asset.sizeBytes));
    response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    response.setHeader('Content-Disposition', 'inline');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(createReadStream(asset.absolutePath));
  }

  @Get(':assetId')
  @ApiOperation({ summary: '读取 GLB 沙盒场景模型公开元数据' })
  getMetadata(@Param('assetId') assetId: string) {
    return this.service.getMetadata(assetId);
  }
}
