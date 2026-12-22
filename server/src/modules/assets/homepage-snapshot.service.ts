import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { SandboxModelAssetsService } from './sandbox-model-assets.service';

const MAX_SNAPSHOT_BYTES = 25 * 1024 * 1024;
export const PUBLISHED_HOMEPAGE_USER = '__published__';

/**
 * 「发布到首页」的服务端持久化：每个用户一份首页快照（沙盒模型 JSON），
 * 只存储不执行。首页启动时读取这份数据作为内容来源。
 */
@Injectable()
export class HomepageSnapshotService {
  private readonly logger = new Logger(HomepageSnapshotService.name);
  private readonly root: string;

  constructor(
    private readonly config: ConfigService,
    private readonly modelAssets?: SandboxModelAssetsService,
  ) {
    this.root = resolve(this.config.get<string>('ASSET_STORAGE_DIR', './uploads'), 'homepage-snapshots');
  }

  private fileFor(userId: string): string {
    const safe = String(userId || 'anonymous').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120) || 'anonymous';
    return resolve(this.root, safe + '.json');
  }

  async save(userId: string, snapshotInput: unknown): Promise<{ ok: true; models: number; publishedAt: string; sizeBytes: number }> {
    const snapshot = snapshotInput && typeof snapshotInput === 'object' && !Array.isArray(snapshotInput)
      ? snapshotInput as Record<string, any> : null;
    if (!snapshot || !Array.isArray(snapshot.models)) {
      throw new BadRequestException('首页快照缺少 models 数组');
    }
    // 新格式快照引用模型资产库：保存前校验并冻结资产清单（旧格式快照原样兼容）。
    const prepared = this.modelAssets
      ? (await this.modelAssets.prepareSnapshotForPublish(snapshot)).snapshot
      : snapshot;
    const publishedAt = new Date().toISOString();
    const payload = JSON.stringify({ ...prepared, publishedAt });
    const sizeBytes = Buffer.byteLength(payload, 'utf8');
    if (sizeBytes > MAX_SNAPSHOT_BYTES) throw new BadRequestException('首页快照超过 25 MB');
    const file = this.fileFor(userId);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, payload, 'utf8');
    this.logger.log('首页快照已保存：' + userId + '，模型 ' + prepared.models.length + ' 个，' + sizeBytes + ' bytes');
    return { ok: true, models: prepared.models.length, publishedAt, sizeBytes };
  }

  async load(userId: string): Promise<{ snapshot: Record<string, any> | null }> {
    try {
      const raw = await readFile(this.fileFor(userId), 'utf8');
      const data = JSON.parse(raw);
      return { snapshot: data && Array.isArray(data.models) ? data : null };
    } catch (error: any) {
      if (error?.code === 'ENOENT') return { snapshot: null };
      this.logger.warn('读取首页快照失败：' + (error?.message || error));
      return { snapshot: null };
    }
  }

  async clear(userId: string): Promise<{ ok: true }> {
    await rm(this.fileFor(userId), { force: true });
    return { ok: true };
  }
}
