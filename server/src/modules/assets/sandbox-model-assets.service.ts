import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  buildFrozenAssetManifest,
  buildSandboxModelAsset,
  canonicalJson,
  collectSnapshotAssetRefs,
  freezeSnapshotAssetManifest,
  isAssetBackedSnapshot,
  normalizeSandboxModelAssetPayload,
  SANDBOX_MODEL_ASSET_TYPES,
  type BuiltSandboxModelAsset,
  type SandboxModelAssetRecord,
  type SandboxModelAssetSnapshotRef,
} from './sandbox-model-asset.util';

interface SandboxModelAssetRow {
  asset_id: string;
  asset_type: string;
  schema_version: number | string;
  version: number | string;
  content_hash: string;
  byte_size: number | string;
  payload: Record<string, any>;
  metadata: Record<string, any> | null;
  created_at: Date | string;
}

function toIso(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? new Date(0).toISOString() : date.toISOString();
}

function toPublicAsset(row: SandboxModelAssetRow): SandboxModelAssetRecord {
  return {
    assetId: String(row.asset_id),
    assetType: String(row.asset_type) as SandboxModelAssetRecord['assetType'],
    schemaVersion: Number(row.schema_version) || 1,
    version: Number(row.version) || 1,
    hash: String(row.content_hash),
    byteSize: Number(row.byte_size) || 0,
    payload: row.payload && typeof row.payload === 'object' ? row.payload : {},
    metadata: row.metadata && typeof row.metadata === 'object' ? row.metadata : {},
    createdAt: toIso(row.created_at),
  };
}

const SELECT_COLUMNS = `asset_id, asset_type, schema_version, version, content_hash, byte_size, payload, metadata, created_at`;

export interface PublicSandboxModelAssetSummary {
  assetId: string;
  assetType: string;
  schemaVersion: number;
  version: number;
  hash: string;
  byteSize: number;
  metadata: Record<string, any>;
  createdAt: string;
}

function toPublicSummary(row: SandboxModelAssetRow): PublicSandboxModelAssetSummary {
  const asset = toPublicAsset(row);
  return {
    assetId: asset.assetId,
    assetType: asset.assetType,
    schemaVersion: asset.schemaVersion,
    version: asset.version,
    hash: asset.hash,
    byteSize: asset.byteSize,
    metadata: asset.metadata,
    createdAt: asset.createdAt,
  };
}

/**
 * 全局共享「沙盒模型资产库」：
 * - 内容寻址（assetId = sma_ + sha256(canonical payload)），相同内容重复写入自动去重；
 * - 资产不可变：一旦写入不再更新/覆盖，修改模型请创建新资产或使用实例级覆盖；
 * - 读接口公开（首页访客可读取已发布资产），写接口需要登录（由控制器 Guard 保护）。
 */
@Injectable()
export class SandboxModelAssetsService {
  constructor(private readonly dataSource: DataSource) {}

  async create(input: unknown): Promise<{ asset: SandboxModelAssetRecord; deduplicated: boolean }> {
    let built: BuiltSandboxModelAsset;
    try {
      const record = input && typeof input === 'object' && !Array.isArray(input)
        ? input as Record<string, unknown>
        : {};
      built = buildSandboxModelAsset({
        assetType: String(record.assetType || ''),
        payload: record.payload,
        metadata: record.metadata,
      });
    } catch (error: any) {
      throw new BadRequestException(error?.message || '模型资产内容无效');
    }
    const existing = await this.findByHash(built.hash);
    if (existing) return { asset: existing, deduplicated: true };
    try {
      const rows = await this.dataSource.query(
        `INSERT INTO sandbox_model_asset
           (asset_id, asset_type, schema_version, version, content_hash, byte_size, payload, metadata)
         VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)
         RETURNING ${SELECT_COLUMNS}`,
        [
          built.assetId,
          built.assetType,
          built.schemaVersion,
          built.version,
          built.hash,
          built.byteSize,
          JSON.stringify(built.payload),
          JSON.stringify(built.metadata),
        ],
      );
      const inserted = Array.isArray(rows) ? rows[0] : null;
      if (inserted) return { asset: toPublicAsset(inserted as SandboxModelAssetRow), deduplicated: false };
    } catch (error: any) {
      if (String(error?.code || '') !== '23505') throw error;
    }
    // 并发写入同一内容：以已存在记录为准（幂等）。
    const raced = await this.findByHash(built.hash);
    if (raced) return { asset: raced, deduplicated: true };
    throw new BadRequestException('模型资产写入失败');
  }

  async get(assetIdInput: string): Promise<SandboxModelAssetRecord> {
    const assetId = String(assetIdInput || '').trim();
    if (!assetId || assetId.length > 96) throw new NotFoundException('模型资产不存在');
    const rows = await this.dataSource.query(
      `SELECT ${SELECT_COLUMNS} FROM sandbox_model_asset WHERE asset_id = $1 LIMIT 1`,
      [assetId],
    );
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) throw new NotFoundException('模型资产不存在');
    return toPublicAsset(row as SandboxModelAssetRow);
  }

  async getMany(assetIdsInput: unknown): Promise<{
    assets: SandboxModelAssetRecord[];
    missing: string[];
  }> {
    if (!Array.isArray(assetIdsInput)) throw new BadRequestException('ids 必须是数组');
    if (assetIdsInput.length > 5000) throw new BadRequestException('一次最多读取 5000 个资产');
    const ids = Array.from(new Set(
      assetIdsInput
        .map((value) => String(value ?? '').trim())
        .filter((value) => value && value.length <= 96),
    ));
    if (!ids.length) return { assets: [], missing: [] };
    const rows = await this.dataSource.query(
      `SELECT ${SELECT_COLUMNS} FROM sandbox_model_asset WHERE asset_id = ANY($1::text[])`,
      [ids],
    );
    const assets = (Array.isArray(rows) ? rows : [])
      .map((row) => toPublicAsset(row as SandboxModelAssetRow))
      .sort((a, b) => a.assetId.localeCompare(b.assetId));
    const found = new Set(assets.map((asset) => asset.assetId));
    return { assets, missing: ids.filter((id) => !found.has(id)) };
  }

  async list(options: { assetType?: string; limit?: number } = {}): Promise<{
    assets: PublicSandboxModelAssetSummary[];
    total: number;
  }> {
    const assetType = String(options.assetType || '').trim();
    if (assetType && !SANDBOX_MODEL_ASSET_TYPES.includes(assetType as any)) {
      throw new BadRequestException('不支持的模型资产类型');
    }
    const limit = Math.min(5000, Math.max(1, Math.floor(Number(options.limit) || 1000)));
    const params: any[] = [];
    let where = '';
    if (assetType) {
      params.push(assetType);
      where = 'WHERE asset_type = $1';
    }
    const rows = await this.dataSource.query(
      `SELECT ${SELECT_COLUMNS} FROM sandbox_model_asset
       ${where}
       ORDER BY created_at ASC, asset_id ASC
       LIMIT ${where ? '$2' : '$1'}`,
      [...params, limit],
    );
    const countRows = await this.dataSource.query(
      `SELECT count(*)::int AS total FROM sandbox_model_asset ${where}`,
      params,
    );
    return {
      assets: (Array.isArray(rows) ? rows : []).map((row) => toPublicSummary(row as SandboxModelAssetRow)),
      total: Number(countRows?.[0]?.total) || 0,
    };
  }

  private async findByHash(hash: string): Promise<SandboxModelAssetRecord | null> {
    const rows = await this.dataSource.query(
      `SELECT ${SELECT_COLUMNS} FROM sandbox_model_asset WHERE content_hash = $1 LIMIT 1`,
      [hash],
    );
    const row = Array.isArray(rows) ? rows[0] : null;
    return row ? toPublicAsset(row as SandboxModelAssetRow) : null;
  }

  /**
   * 校验并冻结发布快照中的资产引用：
   * - 新格式快照（assetFormatVersion=1 或含 assetRef）必须带完整的资产清单；
   * - 每个被引用资产必须存在于资产库且哈希一致（资产不可变，保证已发布版本可复现）。
   * 旧格式快照（无 assetRef）直接原样返回，保持兼容。
   */
  async prepareSnapshotForPublish(snapshot: Record<string, any>): Promise<{
    snapshot: Record<string, any>;
    assetRefs: SandboxModelAssetSnapshotRef[];
    legacy: boolean;
  }> {
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
      throw new BadRequestException('发布快照格式无效');
    }
    if (!isAssetBackedSnapshot(snapshot)) {
      return { snapshot, assetRefs: [], legacy: true };
    }
    let frozen: Record<string, any>;
    try {
      frozen = freezeSnapshotAssetManifest(snapshot);
    } catch (error: any) {
      throw new BadRequestException(error?.message || '发布快照资产清单无效');
    }
    const { refs, issues } = collectSnapshotAssetRefs(frozen);
    if (issues.length) throw new BadRequestException(issues[0]);
    if (!refs.length) {
      // 标记了新格式但没有任何资产引用（例如空白世界）：保留空清单即可。
      return { snapshot: frozen, assetRefs: [], legacy: false };
    }
    const rows = await this.dataSource.query(
      `SELECT ${SELECT_COLUMNS} FROM sandbox_model_asset WHERE asset_id = ANY($1::text[])`,
      [refs.map((ref) => ref.assetId)],
    );
    const existing = new Map<string, SandboxModelAssetRow>();
    for (const row of Array.isArray(rows) ? rows : []) {
      existing.set(String((row as SandboxModelAssetRow).asset_id), row as SandboxModelAssetRow);
    }
    for (const ref of refs) {
      const row = existing.get(ref.assetId);
      if (!row) {
        throw new BadRequestException('发布快照引用的模型资产不存在：' + ref.assetId);
      }
      if (String(row.content_hash) !== ref.hash) {
        throw new BadRequestException('发布快照中的模型资产哈希与资产库不一致：' + ref.assetId);
      }
      if (ref.assetType && String(row.asset_type) !== ref.assetType) {
        throw new BadRequestException('发布快照中的模型资产类型与资产库不一致：' + ref.assetId);
      }
    }
    const manifest = buildFrozenAssetManifest(refs.map((ref) => ({
      ...ref,
      assetType: ref.assetType || String(existing.get(ref.assetId)?.asset_type || ''),
    })));
    return {
      snapshot: { ...frozen, assetFormatVersion: 1, assets: manifest },
      assetRefs: manifest,
      legacy: false,
    };
  }

  /** 校验单条资产对象的规范化载荷（供迁移脚本/测试/管理接口复用）。 */
  normalizePayload(assetType: string, payload: unknown): Record<string, any> {
    try {
      return normalizeSandboxModelAssetPayload(assetType, payload);
    } catch (error: any) {
      throw new BadRequestException(error?.message || '模型资产内容无效');
    }
  }

  canonicalPayloadJson(payload: unknown): string {
    return canonicalJson(payload);
  }
}
