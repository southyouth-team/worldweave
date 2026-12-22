import {
  BadRequestException, ForbiddenException, Injectable, NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { createHash, randomUUID } from 'node:crypto';
import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, relative, resolve, sep } from 'node:path';
import { validateObjectModelSpecV3 } from '../../shared/object-model-spec-v3';
import { SANDBOX_GLB_ID_PATTERN } from './sandbox-glb.service';


export interface UploadedAsset {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

const MAX_PROCEDURAL_SOURCE_LENGTH = 120000;
const MAX_PROCEDURAL_ASSET_BYTES = 2 * 1024 * 1024;

const IMAGE_TYPES: Record<string, { mime: string; extension: string; signature: (buffer: Buffer) => boolean }> = {
  png: { mime: 'image/png', extension: '.png', signature: (b) => b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) },
  jpeg: { mime: 'image/jpeg', extension: '.jpg', signature: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  webp: { mime: 'image/webp', extension: '.webp', signature: (b) => b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' },
};

@Injectable()
export class AssetsService {
  private readonly storageDir: string;
  private readonly visualManifestPath: string;

  constructor(private readonly dataSource: DataSource, config: ConfigService) {
    this.storageDir = resolve(config.get<string>('ASSET_STORAGE_DIR', './uploads'));
    this.visualManifestPath = resolve(this.storageDir, 'campus-visual-assets', 'manifest.json');
  }

  async findAll(userId: string, campusId: string, mapId: string) {
    await this.requireRole(userId, campusId, ['owner', 'admin', 'editor', 'viewer']);
    await this.requireMap(campusId, mapId);
    const rows = await this.dataSource.query(
      `SELECT id,original_name,mime_type,file_size,checksum_sha256,created_at
       FROM campus_asset WHERE campus_id=$1 AND map_id=$2 AND asset_type='base-map'
       ORDER BY created_at DESC,id DESC`,
      [campusId, mapId],
    );
    return rows.map((row: Record<string, unknown>) => ({
      ...row,
      contentPath: `/api/v1/campuses/${campusId}/maps/${mapId}/assets/${row.id}/content`,
    }));
  }

  async uploadBaseMap(userId: string, campusId: string, mapId: string, file: UploadedAsset) {
    await this.requireRole(userId, campusId, ['owner', 'admin', 'editor']);
    await this.requireMap(campusId, mapId);
    if (!file.buffer || file.size < 1 || file.size > 15 * 1024 * 1024) {
      throw new BadRequestException('底图文件不能为空且不能超过 15 MB');
    }
    const detected = Object.values(IMAGE_TYPES).find((type) => type.signature(file.buffer));
    if (!detected || file.mimetype !== detected.mime) {
      throw new BadRequestException('仅支持真实格式匹配的 PNG、JPG、WebP 图片');
    }

    const assetId = randomUUID();
    const objectKey = `${campusId}/${mapId}/${assetId}${detected.extension}`;
    const absolutePath = resolve(this.storageDir, objectKey);
    await mkdir(resolve(absolutePath, '..'), { recursive: true });
    await writeFile(absolutePath, file.buffer, { flag: 'wx' });
    const checksum = createHash('sha256').update(file.buffer).digest('hex');
    try {
      const rows = await this.dataSource.query(
        `INSERT INTO campus_asset
          (campus_id,map_id,asset_type,storage_provider,object_key,original_name,mime_type,file_size,checksum_sha256,metadata,uploaded_by)
         VALUES ($1,$2,'base-map','local-filesystem',$3,$4,$5,$6,$7,$8::jsonb,$9)
         RETURNING id,campus_id,map_id,asset_type,storage_provider,object_key,original_name,mime_type,file_size,checksum_sha256,metadata,created_at`,
        [campusId, mapId, objectKey, basename(file.originalname).slice(0, 255), detected.mime, file.size, checksum,
          JSON.stringify({ source: 'uploaded-base-map' }), userId],
      );
      return { ...rows[0], contentPath: `/api/v1/campuses/${campusId}/maps/${mapId}/assets/${rows[0].id}/content` };
    } catch (error) {
      await rm(absolutePath, { force: true });
      throw error;
    }
  }

  async getBaseMap(userId: string, campusId: string, mapId: string, assetId: string) {
    await this.requireRole(userId, campusId, ['owner', 'admin', 'editor', 'viewer']);
    await this.requireMap(campusId, mapId);
    const rows = await this.dataSource.query(
      `SELECT id,object_key,mime_type,file_size FROM campus_asset
       WHERE id=$1 AND campus_id=$2 AND map_id=$3 AND asset_type='base-map' AND storage_provider='local-filesystem'`,
      [assetId, campusId, mapId],
    );
    if (!rows.length) throw new NotFoundException('底图资源不存在');
    const absolutePath = resolve(this.storageDir, rows[0].object_key);
    // 使用 relative 判断路径是否仍位于存储根目录内，兼容 Windows（\\）和 POSIX（/）。
    const relativePath = relative(this.storageDir, absolutePath);
    if (!relativePath || relativePath === '..' || relativePath.startsWith(`..${sep}`) || isAbsolute(relativePath)) {
      throw new NotFoundException('底图资源路径无效');
    }
    try { await access(absolutePath); }
    catch { throw new NotFoundException('底图文件不存在，请检查存储卷'); }
    return { ...rows[0], absolute_path: absolutePath };
  }


    private visualManifestQueue: Promise<unknown> = Promise.resolve();

  async uploadVisualAsset(userId: string, file: UploadedAsset, metadata: Record<string, unknown>) {
    if (!userId) throw new BadRequestException('缺少上传用户身份');
    if (!file?.buffer || file.size < 1 || file.size > 20 * 1024 * 1024) {
      throw new BadRequestException('素材文件不能为空且不能超过 20 MB');
    }
    const featureId = typeof metadata.featureId === 'string' ? metadata.featureId.trim() : '';
    const viewMode = metadata.viewMode;
    const sourceType = metadata.sourceType;
    const name = typeof metadata.name === 'string' ? metadata.name.trim().slice(0, 160) : '';
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(featureId)) throw new BadRequestException('空间 Feature ID 格式无效');
    if (!['2.5d', '3d'].includes(String(viewMode))) throw new BadRequestException('素材视角必须是 2.5d 或 3d');
    if (!['ai_generated', 'manual_model', 'procedural', 'external'].includes(String(sourceType))) {
      throw new BadRequestException('素材来源类型无效');
    }
    if (!name) throw new BadRequestException('素材名称不能为空');

    const signatures = [
      { ext: '.png', mime: 'image/png', valid: (b: Buffer) => b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) },
      { ext: '.jpg', mime: 'image/jpeg', valid: (b: Buffer) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
      { ext: '.webp', mime: 'image/webp', valid: (b: Buffer) => b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' },
      { ext: '.glb', mime: 'model/gltf-binary', valid: (b: Buffer) => b.length >= 20 && b.toString('ascii', 0, 4) === 'glTF' && b.readUInt32LE(4) === 2 },
    ];
    const detected = signatures.find(item => item.valid(file.buffer));
    if (!detected || (viewMode === '2.5d' && detected.ext === '.glb') || (viewMode === '3d' && detected.ext !== '.glb')) {
      throw new BadRequestException('文件真实格式与所选视角不匹配；2.5D 仅支持 PNG/JPG/WebP，3D 仅支持 GLB');
    }

    const fileId = randomUUID();
    const objectKey = resolve(this.storageDir, 'campus-visual-assets', 'files', fileId + detected.ext);
    const root = resolve(this.storageDir, 'campus-visual-assets');
    const relativePath = relative(root, objectKey);
    if (!relativePath || relativePath.startsWith('..') || isAbsolute(relativePath)) {
      throw new BadRequestException('素材存储路径无效');
    }
    await mkdir(resolve(objectKey, '..'), { recursive: true });
    await writeFile(objectKey, file.buffer, { flag: 'wx' });
    const checksum = createHash('sha256').update(file.buffer).digest('hex');
    const url = '/api/v1/assets/visual-assets/' + fileId + '/content';
    let buildingDesign: Record<string, unknown> | null = null;
    if (viewMode === '2.5d' && typeof metadata.buildingDesign === 'string' && metadata.buildingDesign.trim()) {
      let candidate: any;
      try { candidate = JSON.parse(metadata.buildingDesign); } catch { throw new BadRequestException('建筑结构参数 JSON 无效'); }
      const roofs = ['flat', 'pitched', 'span', 'glass'];
      const templates = ['街区楼 A', '街区楼 B', '庭院楼', '坡顶楼', '教学楼', '宿舍楼', '办公楼', '实验楼', '图书馆', '体育馆'];
      const walls = ['wallCream', 'wallPeach', 'wallMint', 'wall'];
      const read = (key: string, min: number, max: number) => {
        const value = Number(candidate?.[key]);
        if (!Number.isFinite(value)) throw new BadRequestException('建筑结构参数缺少有效字段：' + key);
        return Math.min(max, Math.max(min, value));
      };
      const floors = Math.round(read('floors', 1, 30));
      buildingDesign = {
        schemaVersion: 1,
        source: 'ai-vision-estimate',
        template: templates.includes(candidate?.template) ? candidate.template : '教学楼',
        floors,
        height: read('height', 1, 80),
        heightBasis: 'estimated-scene-units-not-surveyed',
        roofStyle: roofs.includes(candidate?.roofStyle) ? candidate.roofStyle : 'flat',
        roofRise: read('roofRise', 0, 3),
        windowDensity: read('windowDensity', 0.1, 3),
        windowWidth: read('windowWidth', 0.28, 2),
        windowHeight: read('windowHeight', 0.2, 2),
        doorWidth: read('doorWidth', 0.5, 3),
        wallPalette: walls.includes(candidate?.wallPalette) ? candidate.wallPalette : 'wallCream',
        confidence: read('confidence', 0, 1),
        evidence: Array.isArray(candidate?.evidence) ? candidate.evidence.filter((item: unknown) => typeof item === 'string').slice(0, 6).map((item: string) => item.slice(0, 180)) : [],
        limitations: Array.isArray(candidate?.limitations) ? candidate.limitations.filter((item: unknown) => typeof item === 'string').slice(0, 6).map((item: string) => item.slice(0, 180)) : [],
        reviewed: false,
      };
    }

    const manifest = await this.enqueueVisualManifestUpdate(async () => {
      const current = await this.readVisualManifest();
      const assetId = 'campus-' + featureId;
      let asset = current.assets.find((item: any) => item.assetId === assetId);
      if (!asset) {
        asset = {
          assetId,
          name,
          category: 'building',
          sourceType,
          status: 'ready',
          files: [],
          provenance: {
            provider: sourceType === 'ai_generated' ? String(metadata.generationModel || 'AI image generation') : sourceType,
            prompt: typeof metadata.prompt === 'string' ? metadata.prompt.slice(0, 12000) : '',
            createdAt: new Date().toISOString(),
            notes: '经素材工坊人工审核通过后由服务端自动入库',
          },
        };
        current.assets.push(asset);
      }
      if (buildingDesign) asset.buildingDesign = buildingDesign;
      asset.name = name;
      asset.sourceType = sourceType;
      asset.status = 'ready';
      asset.provenance = {
        ...(asset.provenance || {}),
        provider: sourceType === 'ai_generated' ? String(metadata.generationModel || 'AI image generation') : sourceType,
        prompt: typeof metadata.prompt === 'string' ? metadata.prompt.slice(0, 12000) : '',
        createdAt: new Date().toISOString(),
        notes: '经素材工坊人工审核通过后由服务端自动入库',
      };
      asset.files = (asset.files || []).filter((item: any) => item.viewMode !== viewMode || item.role !== 'primary');
      asset.files.push({
        viewMode,
        role: 'primary',
        mediaType: detected.ext === '.glb' ? 'glb' : 'image',
        format: detected.ext.slice(1),
        url,
        fileId,
        checksumSha256: checksum,
        sizeBytes: file.size,
      });
      const binding = current.bindings.find((item: any) => item.featureId === featureId);
      if (binding) binding.assetId = assetId;
      else current.bindings.push({ featureId, assetId });
      await this.writeVisualManifest(current);
      return current;
    });
    return { fileId, assetId: 'campus-' + featureId, url, checksumSha256: checksum, sizeBytes: file.size, manifest };
  }

  async saveObjectSculptAsset(userId: string, input: Record<string, unknown>) {
    if (!userId) throw new BadRequestException('缺少资产保存用户身份');
    const spec = input?.objectSculptSpec as Record<string, any> | undefined;
    if (spec && (!spec.materials || typeof spec.materials !== 'object' || Array.isArray(spec.materials))) spec.materials = {};
    try { validateObjectModelSpecV3(spec); } catch (error) {
      throw new BadRequestException('ObjectModelSpec 3.0 结构无效：' + (error instanceof Error ? error.message : '校验失败'));
    }
    if (!spec || typeof spec !== 'object' || Array.isArray(spec) || spec.schemaVersion !== '3.0'
      || Object.prototype.hasOwnProperty.call(spec, 'generators') || Object.prototype.hasOwnProperty.call(spec, 'constraints')
      || !Array.isArray(spec.componentTree) || spec.componentTree.length < 1 || spec.componentTree.length > 300) {
      throw new BadRequestException('ObjectModelSpec 3.0 结构无效，无法保存');
    }
    const serialized = JSON.stringify(spec);
    if (Buffer.byteLength(serialized, 'utf8') > 2 * 1024 * 1024) throw new BadRequestException('结构化资产数据不能超过 2 MB');
    const assetId = randomUUID();
    const directory = resolve(this.storageDir, 'campus-visual-assets', 'objects');
    await mkdir(directory, { recursive: true });
    const absolutePath = resolve(directory, assetId + '.json');
    const temporaryPath = absolutePath + '.tmp';
    await writeFile(temporaryPath, serialized, { encoding: 'utf8', flag: 'wx' });
    const { rename } = await import('node:fs/promises');
    await rename(temporaryPath, absolutePath);
    const record = {
      assetId,
      name: String(input.name || spec.targetName || '未命名 3D 资产').slice(0, 160),
      category: String(spec.category || input.category || 'other').slice(0, 80),
      objectType: String(spec.objectType || input.objectType || spec.targetName || '3D 资产').slice(0, 120),
      format: 'object-sculpt-json',
      filePath: 'objects/' + assetId + '.json',
      checksumSha256: createHash('sha256').update(serialized).digest('hex'),
      sizeBytes: Buffer.byteLength(serialized, 'utf8'),
      createdBy: userId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    try {
      await this.enqueueVisualManifestUpdate(async () => {
        const manifest = await this.readVisualManifest();
        manifest.objects = Array.isArray(manifest.objects) ? manifest.objects : [];
        manifest.objects.push(record);
        await this.writeVisualManifest(manifest);
      });
    } catch (error) {
      await rm(absolutePath, { force: true });
      throw error;
    }
    return { ...record, spec };
  }

  async getObjectSculptAsset(userId: string, assetId: string) {
    if (!userId) throw new BadRequestException('缺少资产读取用户身份');
    if (!/^[a-f0-9-]{36}$/i.test(assetId)) throw new NotFoundException('结构化资产不存在');
    const manifest = await this.readVisualManifest();
    const record = (manifest.objects || []).find((item: any) => item.assetId === assetId);
    if (!record) throw new NotFoundException('结构化资产不存在');
    if (record.createdBy !== userId) throw new ForbiddenException('无权读取该结构化资产');
    const root = resolve(this.storageDir, 'campus-visual-assets');
    const absolutePath = resolve(root, record.filePath);
    const relativePath = relative(root, absolutePath);
    if (!relativePath || relativePath.startsWith('..') || isAbsolute(relativePath)) throw new NotFoundException('结构化资产路径无效');
    try {
      const content = await readFile(absolutePath, 'utf8');
      const spec = JSON.parse(content);
      if (createHash('sha256').update(content).digest('hex') !== record.checksumSha256) throw new NotFoundException('结构化资产校验失败');
      try { validateObjectModelSpecV3(spec); } catch {
        throw new NotFoundException('结构化资产不是有效的 ObjectModelSpec 3.0');
      }
      return { ...record, spec };
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      throw new NotFoundException('结构化资产文件不存在或内容损坏');
    }
  }

  async saveProceduralAsset(userId: string, input: Record<string, unknown>) {
    if (!userId) throw new BadRequestException('缺少资产保存用户身份');
    const wantsGlbAsset = Boolean(
      (input?.glb && typeof input.glb === 'object' && !Array.isArray(input.glb))
      || input?.format === 'glb-model'
      || input?.assetType === 'glb',
    );
    if (wantsGlbAsset) return this.saveGlbAsset(userId, input);
    const sourceCode = input?.sourceCode;
    if (typeof sourceCode !== 'string' || !sourceCode.trim()) {
      throw new BadRequestException('程序化模型源码不能为空');
    }
    if (sourceCode.length > MAX_PROCEDURAL_SOURCE_LENGTH) {
      throw new BadRequestException('程序化模型源码不能超过 120 KB');
    }
    const rawName = typeof input.name === 'string' && input.name.trim() ? input.name.trim() : '未命名程序化模型';
    const name = rawName.slice(0, 160);
    const category = typeof input.category === 'string' && input.category.trim()
      ? input.category.trim().slice(0, 80) : 'sandbox-model';
    const objectType = typeof input.objectType === 'string' && input.objectType.trim()
      ? input.objectType.trim().slice(0, 120) : '独立 3D 模型';
    const manifest = input.manifest;
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)
      || typeof (manifest as Record<string, unknown>).version === 'undefined') {
      throw new BadRequestException('程序化模型能力清单必须是带 version 字段的对象');
    }
    const normalizeArray = (value: unknown) => (Array.isArray(value) ? value : []);
    const assetId = randomUUID();
    const now = new Date().toISOString();
    const payload = {
      schemaVersion: 1,
      assetId,
      name,
      category,
      objectType,
      sourceCode,
      manifest,
      parameters: normalizeArray(input.parameters),
      parts: normalizeArray(input.parts),
      environmentBindings: normalizeArray(input.environmentBindings),
      createdAt: now,
      updatedAt: now,
    };
    const serialized = JSON.stringify(payload);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_PROCEDURAL_ASSET_BYTES) {
      throw new BadRequestException('程序化模型资产数据不能超过 2 MB');
    }

    const record = {
      assetId,
      name,
      category,
      objectType,
      format: 'procedural-module' as const,
      filePath: 'procedural/' + assetId + '.json',
      checksumSha256: createHash('sha256').update(serialized).digest('hex'),
      sizeBytes: Buffer.byteLength(serialized, 'utf8'),
      createdBy: userId,
      createdAt: now,
      updatedAt: now,
    };
    await this.writeProceduralAssetRecord(record as unknown as Record<string, unknown>, serialized);
    return { ...record };
  }

  /**
   * 保存 GLB 场景模型资产：库存里只存 GLB 引用（assetId/原文件名/当前 GLB 编辑数据），
   * 实际二进制仍由 sandbox-glb 存储提供；删除库存记录不会影响场景里已放置的模型。
   */
  private async saveGlbAsset(userId: string, input: Record<string, unknown>) {
    const glbInput = input?.glb && typeof input.glb === 'object' && !Array.isArray(input.glb)
      ? input.glb as Record<string, unknown>
      : {};
    const sandboxAssetId = String(glbInput.assetId || input?.glbAssetId || '').trim();
    if (!SANDBOX_GLB_ID_PATTERN.test(sandboxAssetId)) {
      throw new BadRequestException('GLB 模型引用无效：assetId 格式不正确');
    }
    const meta = await this.readSandboxGlbMeta(sandboxAssetId);
    if (!meta) {
      throw new BadRequestException('GLB 资源不存在或已失效，无法存入资产库');
    }
    const rawName = typeof input.name === 'string' && input.name.trim() ? input.name.trim() : '未命名 GLB 模型';
    const name = rawName.slice(0, 160);
    const category = typeof input.category === 'string' && input.category.trim()
      ? input.category.trim().slice(0, 80) : 'sandbox-model';
    const objectType = typeof input.objectType === 'string' && input.objectType.trim()
      ? input.objectType.trim().slice(0, 120) : 'GLB 模型';
    const rawEdits = input.edits ?? input.sandboxGlbEdits ?? null;
    if (rawEdits !== null && rawEdits !== undefined
      && (typeof rawEdits !== 'object' || Array.isArray(rawEdits))) {
      throw new BadRequestException('GLB 编辑数据格式无效');
    }
    const edits = rawEdits && typeof rawEdits === 'object' ? rawEdits : null;
    const glb = {
      assetId: sandboxAssetId,
      originalName: String(meta.originalName || glbInput.originalName || 'model.glb').slice(0, 255),
      contentUrl: `/api/v1/assets/sandbox-glb/${sandboxAssetId}/content`,
      ...(Number.isFinite(Number(meta.sizeBytes)) ? { sizeBytes: Number(meta.sizeBytes) } : {}),
      ...(typeof meta.sha256 === 'string' && meta.sha256 ? { sha256: meta.sha256 } : {}),
    };
    const assetId = randomUUID();
    const now = new Date().toISOString();
    const payload = {
      schemaVersion: 1,
      assetId,
      name,
      category,
      objectType,
      format: 'glb-model',
      glb,
      edits,
      createdAt: now,
      updatedAt: now,
    };
    const serialized = JSON.stringify(payload);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_PROCEDURAL_ASSET_BYTES) {
      throw new BadRequestException('GLB 模型资产数据不能超过 2 MB');
    }
    const record = {
      assetId,
      name,
      category,
      objectType,
      format: 'glb-model' as const,
      filePath: 'procedural/' + assetId + '.json',
      checksumSha256: createHash('sha256').update(serialized).digest('hex'),
      sizeBytes: Buffer.byteLength(serialized, 'utf8'),
      createdBy: userId,
      createdAt: now,
      updatedAt: now,
      glb,
    };
    await this.writeProceduralAssetRecord(record as unknown as Record<string, unknown>, serialized);
    return { ...record };
  }

  private async readSandboxGlbMeta(assetId: string): Promise<Record<string, any> | null> {
    try {
      const metaPath = resolve(this.storageDir, 'sandbox-glb', 'meta', `${assetId}.json`);
      const raw = await readFile(metaPath, 'utf8');
      const meta = JSON.parse(raw);
      if (!meta || typeof meta !== 'object' || meta.assetId !== assetId) return null;
      return meta as Record<string, any>;
    } catch {
      return null;
    }
  }

  private async writeProceduralAssetRecord(record: Record<string, unknown>, serialized: string) {
    const assetId = String(record.assetId);
    const directory = resolve(this.storageDir, 'campus-visual-assets', 'procedural');
    await mkdir(directory, { recursive: true });
    const absolutePath = resolve(directory, assetId + '.json');
    const temporaryPath = absolutePath + '.tmp';
    await writeFile(temporaryPath, serialized, { encoding: 'utf8', flag: 'wx' });
    const { rename } = await import('node:fs/promises');
    await rename(temporaryPath, absolutePath);
    try {
      await this.enqueueVisualManifestUpdate(async () => {
        const visualManifest = await this.readVisualManifest();
        visualManifest.proceduralAssets = Array.isArray(visualManifest.proceduralAssets)
          ? visualManifest.proceduralAssets : [];
        visualManifest.proceduralAssets.push(record);
        await this.writeVisualManifest(visualManifest);
      });
    } catch (error) {
      await rm(absolutePath, { force: true });
      throw error;
    }
  }

  async listProceduralAssets(userId: string) {
    if (!userId) throw new BadRequestException('缺少资产读取用户身份');
    const visualManifest = await this.readVisualManifest();
    const records = Array.isArray(visualManifest.proceduralAssets) ? visualManifest.proceduralAssets : [];
    return records
      .filter((record: any) => record.createdBy === userId)
      .map((record: any) => ({
        assetId: record.assetId,
        name: record.name,
        category: record.category,
        objectType: record.objectType,
        format: record.format,
        assetType: record.format === 'glb-model' ? 'glb' : 'procedural',
        ...(record.glb && typeof record.glb === 'object' ? { glb: { ...record.glb } } : {}),
        filePath: record.filePath,
        checksumSha256: record.checksumSha256,
        sizeBytes: record.sizeBytes,
        createdBy: record.createdBy,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
      }));
  }

  async getProceduralAsset(userId: string, assetId: string) {
    if (!userId) throw new BadRequestException('缺少资产读取用户身份');
    if (!/^[a-f0-9-]{36}$/i.test(assetId)) throw new NotFoundException('程序化模型资产不存在');
    const visualManifest = await this.readVisualManifest();
    const record = (visualManifest.proceduralAssets || []).find((item: any) => item.assetId === assetId);
    if (!record) throw new NotFoundException('程序化模型资产不存在');
    if (record.createdBy !== userId) throw new ForbiddenException('无权读取该程序化模型资产');
    const root = resolve(this.storageDir, 'campus-visual-assets');
    const absolutePath = resolve(root, record.filePath);
    const relativePath = relative(root, absolutePath);
    if (!relativePath || relativePath.startsWith('..') || isAbsolute(relativePath)) {
      throw new NotFoundException('程序化模型资产路径无效');
    }
    try {
      const content = await readFile(absolutePath, 'utf8');
      if (createHash('sha256').update(content).digest('hex') !== record.checksumSha256) {
        throw new NotFoundException('程序化模型资产校验失败');
      }
      const payload = JSON.parse(content);
      if (record.format === 'glb-model' || payload.format === 'glb-model') {
        return {
          ...record,
          format: 'glb-model',
          assetType: 'glb',
          glb: payload.glb && typeof payload.glb === 'object' ? payload.glb : (record.glb || null),
          edits: payload.edits && typeof payload.edits === 'object' && !Array.isArray(payload.edits)
            ? payload.edits : null,
        };
      }
      return {
        ...record,
        assetType: 'procedural',
        sourceCode: payload.sourceCode,
        manifest: payload.manifest,
        parameters: Array.isArray(payload.parameters) ? payload.parameters : [],
        parts: Array.isArray(payload.parts) ? payload.parts : [],
        environmentBindings: Array.isArray(payload.environmentBindings) ? payload.environmentBindings : [],
      };
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      throw new NotFoundException('程序化模型资产文件不存在或内容损坏');
    }
  }

  async renameProceduralAsset(userId: string, assetId: string, newName: unknown) {
    if (!userId) throw new BadRequestException('缺少资产保存用户身份');
    if (!/^[a-f0-9-]{36}$/i.test(assetId)) throw new NotFoundException('程序化模型资产不存在');
    const name = typeof newName === 'string' ? newName.trim().slice(0, 160) : '';
    if (!name) throw new BadRequestException('资产名称不能为空');

    return this.enqueueVisualManifestUpdate(async () => {
      const visualManifest = await this.readVisualManifest();
      visualManifest.proceduralAssets = Array.isArray(visualManifest.proceduralAssets)
        ? visualManifest.proceduralAssets : [];
      const record = visualManifest.proceduralAssets.find((item: any) => item.assetId === assetId);
      if (!record) throw new NotFoundException('程序化模型资产不存在');
      if (record.createdBy !== userId) throw new ForbiddenException('无权修改该程序化模型资产');
      record.name = name;
      record.updatedAt = new Date().toISOString();
      await this.writeVisualManifest(visualManifest);
      return { ...record };
    });
  }

  async deleteProceduralAsset(userId: string, assetId: string) {
    if (!userId) throw new BadRequestException('缺少资产保存用户身份');
    if (!/^[a-f0-9-]{36}$/i.test(assetId)) return { assetId, deleted: false };
    const visualManifest = await this.readVisualManifest();
    const records = Array.isArray(visualManifest.proceduralAssets) ? visualManifest.proceduralAssets : [];
    const record = records.find((item: any) => item.assetId === assetId);
    if (!record) return { assetId, deleted: false };
    if (record.createdBy !== userId) throw new ForbiddenException('无权删除该程序化模型资产');

    const root = resolve(this.storageDir, 'campus-visual-assets');
    const absolutePath = resolve(root, record.filePath);
    const relativePath = relative(root, absolutePath);
    if (!relativePath || relativePath.startsWith('..') || isAbsolute(relativePath)) {
      throw new NotFoundException('程序化模型资产路径无效');
    }
    await this.enqueueVisualManifestUpdate(async () => {
      const current = await this.readVisualManifest();
      current.proceduralAssets = (Array.isArray(current.proceduralAssets) ? current.proceduralAssets : [])
        .filter((item: any) => item.assetId !== assetId);
      await this.writeVisualManifest(current);
    });
    await rm(absolutePath, { force: true });
    return { assetId, deleted: true };
  }

  async getVisualAssetManifest() {
    return this.readVisualManifest();
  }

  async getVisualAssetContent(fileId: string) {
    if (!/^[a-f0-9-]{36}$/i.test(fileId)) throw new NotFoundException('素材文件不存在');
    const manifest = await this.readVisualManifest();
    const file = manifest.assets.flatMap((asset: any) => asset.files || []).find((item: any) => item.fileId === fileId);
    if (!file) throw new NotFoundException('素材文件不存在');
    const extension = String(file.format || '').toLowerCase();
    const allowed = ['png', 'jpg', 'jpeg', 'webp', 'glb'];
    if (!allowed.includes(extension)) throw new NotFoundException('素材格式无效');
    const absolutePath = resolve(this.storageDir, 'campus-visual-assets', 'files', fileId + (extension === 'jpeg' ? '.jpg' : '.' + extension));
    try {
      await readFile(absolutePath, { flag: 'r' });
    } catch {
      throw new NotFoundException('素材文件不存在，请检查服务器持久化存储卷');
    }
    const mimeType = extension === 'glb' ? 'model/gltf-binary' : extension === 'jpg' || extension === 'jpeg' ? 'image/jpeg' : extension === 'webp' ? 'image/webp' : 'image/png';
    return { absolutePath, mimeType, size: Number(file.sizeBytes || 0) };
  }

  private async enqueueVisualManifestUpdate<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.visualManifestQueue.then(operation, operation);
    this.visualManifestQueue = next.then(() => undefined, () => undefined);
    return next;
  }

  private async readVisualManifest() {
    try {
      const content = await readFile(this.visualManifestPath, 'utf8');
      const parsed = JSON.parse(content);
      if (parsed?.schemaVersion !== 1 || !Array.isArray(parsed.assets) || !Array.isArray(parsed.bindings)) {
        throw new Error('校园视觉资产清单结构无效');
      }
      return parsed;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return {
        schemaVersion: 1,
        idStrategy: 'stable-spatial-feature-id',
        assetRoots: ['/assets/campus/', '/models/buildings/', '/api/v1/assets/visual-assets/'],
        viewModes: ['2.5d', '3d', 'shared'],
        sourceTypes: ['ai_generated', 'manual_model', 'procedural', 'external'],
        statuses: ['draft', 'review', 'ready', 'archived'],
        assets: [],
        objects: [],
        bindings: [],
      };
    }
  }

  private async writeVisualManifest(manifest: Record<string, any>) {
    const directory = resolve(this.storageDir, 'campus-visual-assets');
    await mkdir(directory, { recursive: true });
    const temporaryPath = this.visualManifestPath + '.tmp';
    await writeFile(temporaryPath, JSON.stringify(manifest, null, 2), { encoding: 'utf8' });
    const { rename } = await import('node:fs/promises');
    await rename(temporaryPath, this.visualManifestPath);
  }

  private async requireMap(campusId: string, mapId: string) {
    const rows = await this.dataSource.query('SELECT id FROM campus_map WHERE id=$1 AND campus_id=$2', [mapId, campusId]);
    if (!rows.length) throw new NotFoundException('地图项目不存在');
  }

  private async requireRole(userId: string, campusId: string, allowed: string[]) {
    const rows = await this.dataSource.query('SELECT role FROM campus_member WHERE campus_id=$1 AND user_id=$2', [campusId, userId]);
    if (!rows.length) throw new NotFoundException('学校不存在或无权访问');
    if (!allowed.includes(rows[0].role)) throw new ForbiddenException('当前角色无权执行此操作');
  }
}
