import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import type { UploadedAsset } from './assets.service';

export const SANDBOX_GLB_MAX_BYTES = 30 * 1024 * 1024;
export const SANDBOX_GLB_CONTENT_TYPE = 'model/gltf-binary';
export const SANDBOX_GLB_ID_PATTERN = /^sglb-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const GLB_MAGIC = 'glTF';
const GLB_JSON_CHUNK_TYPE = 0x4e4f534a;

export interface SandboxGlbMetadata {
  schemaVersion: 1;
  assetId: string;
  originalName: string;
  sizeBytes: number;
  sha256: string;
  contentType: string;
  uploadedBy: string;
  createdAt: string;
}

export interface PublicSandboxGlbMetadata {
  assetId: string;
  originalName: string;
  sizeBytes: number;
  sha256: string;
  contentType: string;
  createdAt: string;
  contentUrl: string;
}

export interface ParsedGlb {
  version: number;
  json: Record<string, any>;
}

/**
 * 校验 GLB 二进制结构（magic / version / length / JSON chunk）并检查自包含性。
 * 原始 GLB 会交给浏览器 GLTFLoader 解析；服务端先挡掉损坏文件和外部 uri 引用，
 * 避免加载失败、外部资源探测或不必要的数据外泄。
 */
export function parseSandboxGlbBinary(buffer: Buffer): ParsedGlb {
  if (!Buffer.isBuffer(buffer) || buffer.length < 20) {
    throw new BadRequestException('GLB 文件损坏或不完整');
  }
  if (buffer.toString('ascii', 0, 4) !== GLB_MAGIC) {
    throw new BadRequestException('文件头不是有效的 GLB（缺少 glTF magic）');
  }
  const version = buffer.readUInt32LE(4);
  if (version !== 2) {
    throw new BadRequestException('仅支持 glTF 2.0 的 GLB 文件');
  }
  const declaredLength = buffer.readUInt32LE(8);
  if (declaredLength !== buffer.length) {
    throw new BadRequestException('GLB 文件长度字段与实际文件不一致，文件可能已损坏');
  }

  let offset = 12;
  let json: Record<string, any> | null = null;
  let chunkIndex = 0;
  while (offset < buffer.length) {
    if (offset + 8 > buffer.length) {
      throw new BadRequestException('GLB 分块头不完整，文件已损坏');
    }
    const chunkLength = buffer.readUInt32LE(offset);
    const chunkType = buffer.readUInt32LE(offset + 4);
    const dataStart = offset + 8;
    const dataEnd = dataStart + chunkLength;
    if (dataEnd > buffer.length) {
      throw new BadRequestException('GLB 分块长度越界，文件已损坏');
    }
    if (chunkIndex === 0) {
      if (chunkType !== GLB_JSON_CHUNK_TYPE) {
        throw new BadRequestException('GLB 首个分块不是 JSON 描述块，文件已损坏');
      }
      const text = buffer.toString('utf8', dataStart, dataEnd);
      try {
        json = JSON.parse(text);
      } catch {
        throw new BadRequestException('GLB 内嵌 JSON 无法解析，文件已损坏');
      }
      if (!json || typeof json !== 'object' || Array.isArray(json)) {
        throw new BadRequestException('GLB 内嵌 JSON 结构无效');
      }
    }
    offset = dataEnd;
    chunkIndex += 1;
  }
  if (!json) {
    throw new BadRequestException('GLB 缺少 JSON 描述块');
  }
  assertSelfContainedGlb(json);
  return { version, json };
}

function assertSelfContainedGlb(json: Record<string, any>): void {
  for (const section of ['buffers', 'images'] as const) {
    const entries = json?.[section];
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      const uri = entry && typeof entry === 'object' ? entry.uri : undefined;
      if (typeof uri !== 'string' || !uri.trim()) continue;
      if (!/^data:/i.test(uri.trim())) {
        throw new BadRequestException(
          `GLB 模型引用了外部资源（${section}），请导出为自包含单文件 GLB（在 Blender 导出时把贴图与缓冲内嵌）`,
        );
      }
    }
  }
}

export function sanitizeSandboxGlbOriginalName(name: string): string {
  const base = String(name || '').replace(/\\/g, '/').split('/').pop() || '';
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'model.glb';
  const hasExtension = /\.glb$/i.test(cleaned);
  const extension = hasExtension ? cleaned.slice(-4) : '.glb';
  const stem = hasExtension ? cleaned.slice(0, -4) : cleaned;
  if (!stem.trim()) return 'model.glb';
  return stem.slice(0, 180 - extension.length) + extension;
}

@Injectable()
export class SandboxGlbService {
  private readonly root: string;
  private readonly filesDir: string;
  private readonly metaDir: string;

  constructor(config: ConfigService) {
    this.root = resolve(config.get<string>('ASSET_STORAGE_DIR', './uploads'), 'sandbox-glb');
    this.filesDir = resolve(this.root, 'files');
    this.metaDir = resolve(this.root, 'meta');
  }

  async upload(uploadedBy: string, file?: UploadedAsset): Promise<PublicSandboxGlbMetadata> {
    if (!file) throw new BadRequestException('请上传 GLB 文件，字段名为 file');
    const uploader = String(uploadedBy || '').trim();
    if (!uploader) throw new BadRequestException('无法识别上传用户');
    const rawName = String(file.originalname || '').trim();
    if (!rawName || !/\.glb$/i.test(rawName)) {
      throw new BadRequestException('仅支持上传单文件 .glb 模型');
    }
    const buffer = Buffer.isBuffer(file.buffer) ? file.buffer : null;
    if (!buffer || buffer.length < 1) {
      throw new BadRequestException('GLB 文件为空或无效');
    }
    if (buffer.length > SANDBOX_GLB_MAX_BYTES || Number(file.size) > SANDBOX_GLB_MAX_BYTES) {
      throw new BadRequestException('GLB 文件不能超过 30 MB');
    }
    parseSandboxGlbBinary(buffer);

    const assetId = `sglb-${randomUUID()}`;
    const metadata: SandboxGlbMetadata = {
      schemaVersion: 1,
      assetId,
      originalName: sanitizeSandboxGlbOriginalName(rawName),
      sizeBytes: buffer.length,
      sha256: createHash('sha256').update(buffer).digest('hex'),
      contentType: SANDBOX_GLB_CONTENT_TYPE,
      uploadedBy: uploader,
      createdAt: new Date().toISOString(),
    };

    await mkdir(this.filesDir, { recursive: true });
    await mkdir(this.metaDir, { recursive: true });
    const contentPath = this.contentPath(assetId);
    const metaPath = this.metaPath(assetId);
    try {
      // assetId 为随机 UUID，每个资源独立写入（wx 拒绝覆盖），并发上传互不干扰。
      await writeFile(contentPath, buffer, { flag: 'wx' });
      await writeFile(metaPath, JSON.stringify(metadata, null, 2), { encoding: 'utf8', flag: 'wx' });
    } catch (error) {
      await unlink(contentPath).catch(() => undefined);
      await unlink(metaPath).catch(() => undefined);
      throw error;
    }
    return this.toPublicMetadata(metadata);
  }

  async getMetadata(assetId: string): Promise<PublicSandboxGlbMetadata> {
    const metadata = await this.readMetadata(assetId);
    return this.toPublicMetadata(metadata);
  }

  async getContent(assetId: string): Promise<{ absolutePath: string; metadata: SandboxGlbMetadata; sizeBytes: number }> {
    const metadata = await this.readMetadata(assetId);
    const absolutePath = this.contentPath(metadata.assetId);
    let info;
    try {
      info = await stat(absolutePath);
    } catch (error: any) {
      if (error?.code === 'ENOENT') throw new NotFoundException('GLB 资源文件不存在');
      throw error;
    }
    if (!info.isFile()) throw new NotFoundException('GLB 资源文件不存在');
    return { absolutePath, metadata, sizeBytes: info.size };
  }

  private async readMetadata(assetId: string): Promise<SandboxGlbMetadata> {
    const key = String(assetId || '');
    if (!SANDBOX_GLB_ID_PATTERN.test(key)) {
      throw new NotFoundException('GLB 资源不存在');
    }
    let raw: string;
    try {
      raw = await readFile(this.metaPath(key), 'utf8');
    } catch (error: any) {
      if (error?.code === 'ENOENT') throw new NotFoundException('GLB 资源不存在');
      throw error;
    }
    let metadata: SandboxGlbMetadata;
    try {
      metadata = JSON.parse(raw);
    } catch {
      throw new NotFoundException('GLB 资源元数据损坏');
    }
    if (!metadata || metadata.assetId !== key || typeof metadata.originalName !== 'string') {
      throw new NotFoundException('GLB 资源不存在');
    }
    const contentPath = this.contentPath(key);
    if (!contentPath.startsWith(this.filesDir + sep)) {
      throw new NotFoundException('GLB 资源不存在');
    }
    return metadata;
  }

  private contentPath(assetId: string): string {
    return resolve(this.filesDir, `${assetId}.glb`);
  }

  private metaPath(assetId: string): string {
    return resolve(this.metaDir, `${assetId}.json`);
  }

  private toPublicMetadata(metadata: SandboxGlbMetadata): PublicSandboxGlbMetadata {
    // 上传者 id 只保留在服务端元数据文件中，不通过公开接口暴露。
    return {
      assetId: metadata.assetId,
      originalName: metadata.originalName,
      sizeBytes: metadata.sizeBytes,
      sha256: metadata.sha256,
      contentType: metadata.contentType,
      createdAt: metadata.createdAt,
      contentUrl: `/api/v1/assets/sandbox-glb/${metadata.assetId}/content`,
    };
  }
}
