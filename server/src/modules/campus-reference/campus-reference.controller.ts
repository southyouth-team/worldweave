import { Controller, Get, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { CampusReferenceService } from './campus-reference.service';

@ApiTags('campus-reference')
@Controller('campus-reference')
export class CampusReferenceController {
  constructor(private readonly service: CampusReferenceService) {}

  @Get('v2')
  @ApiOperation({ summary: '读取参考校园 v2 完整数据集（公开只读，无需登录）' })
  async loadV2(@Res({ passthrough: true }) res: Response) {
    const result = await this.service.loadV2();
    // 有数据时可被浏览器/CDN 短暂缓存；空结果不缓存，便于灌库后立即生效。
    res.setHeader(
      'Cache-Control',
      result.dataset ? 'public, max-age=300, stale-while-revalidate=600' : 'no-store',
    );
    return result;
  }
}
