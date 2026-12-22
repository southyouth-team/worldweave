import { createHash } from 'node:crypto';

export const SANDBOX_MODEL_ASSET_SCHEMA_VERSION = 1;
export const SANDBOX_MODEL_ASSET_ID_PREFIX = 'sma_';
export const SANDBOX_MODEL_ASSET_MAX_BYTES = 24 * 1024 * 1024;
export const SANDBOX_MODEL_ASSET_MAX_METADATA_BYTES = 256 * 1024;
export const SANDBOX_MODEL_ASSET_TYPES = ['recipe', 'procedural', 'serialized', 'glb'] as const;
export type SandboxModelAssetType = (typeof SANDBOX_MODEL_ASSET_TYPES)[number];
export const SANDBOX_MODEL_ASSET_RECIPE_KINDS = ['building', 'road', 'area', 'tree'] as const;
export type SandboxModelAssetRecipeKind = (typeof SANDBOX_MODEL_ASSET_RECIPE_KINDS)[number];

export const SANDBOX_MODEL_ASSET_SNAPSHOT_FORMAT_VERSION = 1;

export interface SandboxModelAssetRef {
  assetId: string;
  hash: string;
  version: number;
}

export interface SandboxModelAssetRecord {
  assetId: string;
  assetType: SandboxModelAssetType;
  schemaVersion: number;
  version: number;
  hash: string;
  byteSize: number;
  payload: Record<string, unknown>;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface SandboxModelAssetSnapshotRef extends SandboxModelAssetRef {
  assetType?: string;
}

const FORBIDDEN_METADATA_KEYS = new Set([
  'uploadedby',
  'createdby',
  'userid',
  'requesterid',
  'email',
  'token',
  'secret',
  'password',
  'apikey',
  'authorization',
  'sessiontoken',
  'ip',
]);

function isPlainObject(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** 深度排序对象键，保证同一内容在不同序列化顺序下哈希一致。 */
export function sortJsonKeysDeep(value: any): any {
  if (Array.isArray(value)) return value.map(sortJsonKeysDeep);
  if (!isPlainObject(value)) return value;
  const result: Record<string, any> = {};
  for (const key of Object.keys(value).sort()) {
    if (value[key] === undefined) continue;
    result[key] = sortJsonKeysDeep(value[key]);
  }
  return result;
}

/** 规范化 JSON 字符串（键排序、忽略 undefined），用于内容哈希与确定性比较。 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortJsonKeysDeep(value ?? null));
}

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function stripUndefinedDeep(value: any): any {
  if (Array.isArray(value)) return value.filter((item) => item !== undefined).map(stripUndefinedDeep);
  if (!isPlainObject(value)) return value;
  const result: Record<string, any> = {};
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined) continue;
    result[key] = stripUndefinedDeep(item);
  }
  return result;
}

function stripRecipeInstanceFields(recipe: Record<string, any>): Record<string, any> {
  const cleaned: Record<string, any> = {};
  for (const [key, value] of Object.entries(recipe)) {
    // 这些字段标识实例而非资产内容：同一模型放在不同位置/不同名称仍应共享同一份资产。
    if (key === 'featureId' || key === 'name' || key === 'position' || key === 'createdAt' || key === 'generatedAt') continue;
    if (value === undefined) continue;
    cleaned[key] = value;
  }
  return cleaned;
}

const SERIALIZED_TEXTURE_KEYS = new Set([
  'map', 'alphaMap', 'aoMap', 'bumpMap', 'clearcoatMap', 'clearcoatNormalMap',
  'clearcoatRoughnessMap', 'displacementMap', 'emissiveMap', 'envMap', 'gradientMap',
  'iridescenceMap', 'iridescenceThicknessMap', 'lightMap', 'metalnessMap', 'normalMap',
  'roughnessMap', 'sheenColorMap', 'sheenRoughnessMap', 'specularColorMap',
  'specularIntensityMap', 'specularMap', 'thicknessMap', 'transmissionMap',
]);

function collectUuidMap(list: any, prefix: string): Map<string, string> {
  const map = new Map<string, string>();
  if (!Array.isArray(list)) return map;
  list.forEach((item, index) => {
    if (isPlainObject(item) && typeof item.uuid === 'string' && item.uuid) {
      map.set(item.uuid, prefix + index);
    }
  });
  return map;
}

function stripObjectUserDataTransient(userData: any): any {
  if (!isPlainObject(userData)) return userData;
  const result: Record<string, any> = {};
  for (const [key, value] of Object.entries(userData)) {
    if (key === 'sandboxModelId' || key === 'isSandboxModel' || key === 'staticBatched'
      || key === 'proceduralModelCapabilityControlDocument') continue;
    result[key] = stripNestedUuids(value);
  }
  return result;
}

function stripNestedUuids(value: any): any {
  if (Array.isArray(value)) return value.map(stripNestedUuids);
  if (!isPlainObject(value)) return value;
  const result: Record<string, any> = {};
  for (const [key, item] of Object.entries(value)) {
    if (key === 'uuid') continue;
    result[key] = stripNestedUuids(item);
  }
  return result;
}

/**
 * 序列化模型（Three.js Object3D.toJSON 包装）规范化：
 * - 几何/材质/贴图/图片的 uuid 按数组顺序重映射为确定性 ID，并同步改写网格/材质的引用，
 *   既保留 ObjectLoader 反序列化所需的引用关系，又让相同模型在不同 UUID 下得到同一内容哈希；
 * - 场景节点 uuid 不属于模型内容，移除；
 * - 根节点变换归零（位置/旋转/缩放由场景实例保存）。
 */
function normalizeSerializedRootTransform(objectInput: any): any {
  if (!isPlainObject(objectInput)) return objectInput;
  const object: Record<string, any> = JSON.parse(JSON.stringify(objectInput));
  const isWrapper = isPlainObject(object.object);
  if (!isWrapper) return object;
  const geometryMap = collectUuidMap(object.geometries, 'geo_');
  const materialMap = collectUuidMap(object.materials, 'mat_');
  const textureMap = collectUuidMap(object.textures, 'tex_');
  const imageMap = collectUuidMap(object.images, 'img_');
  const remap = (value: any, map: Map<string, string>) => (
    typeof value === 'string' && map.has(value) ? map.get(value) : value
  );
  if (Array.isArray(object.geometries)) {
    for (const geometry of object.geometries) {
      if (isPlainObject(geometry) && typeof geometry.uuid === 'string' && geometryMap.has(geometry.uuid)) {
        geometry.uuid = geometryMap.get(geometry.uuid);
      }
    }
  }
  if (Array.isArray(object.materials)) {
    for (const material of object.materials) {
      if (!isPlainObject(material)) continue;
      if (typeof material.uuid === 'string' && materialMap.has(material.uuid)) {
        material.uuid = materialMap.get(material.uuid);
      }
      for (const key of Object.keys(material)) {
        if (SERIALIZED_TEXTURE_KEYS.has(key)) material[key] = remap(material[key], textureMap);
      }
    }
  }
  if (Array.isArray(object.textures)) {
    for (const texture of object.textures) {
      if (!isPlainObject(texture)) continue;
      if (typeof texture.uuid === 'string' && textureMap.has(texture.uuid)) {
        texture.uuid = textureMap.get(texture.uuid);
      }
      if (texture.image !== undefined) texture.image = remap(texture.image, imageMap);
    }
  }
  if (Array.isArray(object.images)) {
    for (const image of object.images) {
      if (isPlainObject(image) && typeof image.uuid === 'string' && imageMap.has(image.uuid)) {
        image.uuid = imageMap.get(image.uuid);
      }
    }
  }
  const cleanNode = (node: any) => {
    if (Array.isArray(node)) {
      for (const item of node) cleanNode(item);
      return;
    }
    if (!isPlainObject(node)) return;
    delete node.uuid;
    if (typeof node.geometry === 'string') node.geometry = remap(node.geometry, geometryMap);
    else if (Array.isArray(node.geometry)) node.geometry = node.geometry.map((value: any) => remap(value, geometryMap));
    if (typeof node.material === 'string') node.material = remap(node.material, materialMap);
    else if (Array.isArray(node.material)) node.material = node.material.map((value: any) => remap(value, materialMap));
    if (node.userData !== undefined) node.userData = stripObjectUserDataTransient(node.userData);
    if (Array.isArray(node.children)) cleanNode(node.children);
  };
  const root = object.object;
  if (isPlainObject(root)) {
    root.matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    delete root.position;
    delete root.rotation;
    delete root.quaternion;
    delete root.scale;
    cleanNode(root);
  }
  return object;
}

function assertRecipePayload(payload: Record<string, any>): Record<string, any> {
  const recipeKind = String(payload.recipeKind || '').trim();
  if (!SANDBOX_MODEL_ASSET_RECIPE_KINDS.includes(recipeKind as SandboxModelAssetRecipeKind)) {
    throw new Error('recipe 资产缺少受支持的 recipeKind（building/road/area/tree）');
  }
  if (!isPlainObject(payload.recipe)) {
    throw new Error('recipe 资产缺少 recipe 对象');
  }
  return {
    schemaVersion: SANDBOX_MODEL_ASSET_SCHEMA_VERSION,
    recipeKind,
    recipe: stripRecipeInstanceFields(cloneJson(payload.recipe)),
  };
}

/**
 * 按资产类型归一 payload：
 * - recipe：去掉实例标识/位置字段，只保留模型构建描述；
 * - serialized：去掉 uuid、运行时 sandboxModelId 等会随实例变化的临时字段；
 * - procedural：保留程序化源码与参数/能力清单（只做深拷贝）；
 * - glb：规范化对已上传 GLB 资源引用的描述。
 * 归一结果同时用于内容哈希与入库，保证「相同内容只存一份」。
 */
export function normalizeSandboxModelAssetPayload(assetTypeInput: string, payloadInput: unknown): Record<string, any> {
  const assetType = String(assetTypeInput || '').trim() as SandboxModelAssetType;
  if (!SANDBOX_MODEL_ASSET_TYPES.includes(assetType)) {
    throw new Error('不支持的模型资产类型：' + String(assetTypeInput || ''));
  }
  if (!isPlainObject(payloadInput)) {
    throw new Error('模型资产 payload 必须是对象');
  }
  const payload = cloneJson(payloadInput);
  if (assetType === 'recipe') return assertRecipePayload(payload);
  if (assetType === 'procedural') {
    const source = typeof payload.sourceCode === 'string'
      ? payload.sourceCode
      : (typeof payload.source === 'string' ? payload.source : '');
    if (!source.trim()) throw new Error('procedural 资产缺少程序化源码');
    return {
      ...stripUndefinedDeep(payload),
      schemaVersion: SANDBOX_MODEL_ASSET_SCHEMA_VERSION,
      sourceCode: source,
      ...(payload.source !== undefined ? { source } : {}),
    };
  }
  if (assetType === 'serialized') {
    if (!isPlainObject(payload.object)) throw new Error('serialized 资产缺少 object 数据');
    const object = normalizeSerializedRootTransform(payload.object);
    return {
      schemaVersion: SANDBOX_MODEL_ASSET_SCHEMA_VERSION,
      object: stripUndefinedDeep(sortJsonKeysDeep(object)),
    };
  }
  // glb：引用已上传的 sandbox-glb 资源。
  const glb = isPlainObject(payload.sandboxGlb) ? payload.sandboxGlb : payload;
  const assetId = String(glb.assetId || '').trim();
  if (!assetId) throw new Error('glb 资产缺少引用的 sandboxGlb.assetId');
  const normalizedGlb: Record<string, any> = {
    assetId,
    ...(typeof glb.originalName === 'string' && glb.originalName.trim() ? { originalName: glb.originalName.trim() } : {}),
    ...(typeof glb.contentUrl === 'string' && glb.contentUrl.trim() ? { contentUrl: glb.contentUrl.trim() } : {}),
    ...(Number.isFinite(Number(glb.sizeBytes)) && Number(glb.sizeBytes) > 0 ? { sizeBytes: Number(glb.sizeBytes) } : {}),
    ...(typeof glb.sha256 === 'string' && glb.sha256.trim() ? { sha256: glb.sha256.trim() } : {}),
  };
  return {
    schemaVersion: SANDBOX_MODEL_ASSET_SCHEMA_VERSION,
    sandboxGlb: normalizedGlb,
  };
}

function sanitizeMetadataValue(value: any, depth = 0): any {
  if (depth > 12) return null;
  if (Array.isArray(value)) {
    return value.slice(0, 4096).map((item) => sanitizeMetadataValue(item, depth + 1));
  }
  if (!isPlainObject(value)) {
    if (typeof value === 'string') return value.slice(0, 12000);
    return value;
  }
  const result: Record<string, any> = {};
  for (const [key, item] of Object.entries(value)) {
    if (FORBIDDEN_METADATA_KEYS.has(key.toLowerCase())) continue;
    if (item === undefined) continue;
    result[key] = sanitizeMetadataValue(item, depth + 1);
  }
  return result;
}

/** 元数据只用于展示/索引，不进入内容哈希；写入与响应前剔除可能的敏感字段。 */
export function sanitizeSandboxModelAssetMetadata(metadataInput: unknown): Record<string, any> {
  if (!isPlainObject(metadataInput)) return {};
  const sanitized = sanitizeMetadataValue(metadataInput);
  return sanitized && typeof sanitized === 'object' && !Array.isArray(sanitized) ? sanitized : {};
}

export interface BuiltSandboxModelAsset {
  assetId: string;
  assetType: SandboxModelAssetType;
  schemaVersion: number;
  version: number;
  hash: string;
  byteSize: number;
  payload: Record<string, any>;
  metadata: Record<string, any>;
}

export function buildSandboxModelAsset(input: {
  assetType: string;
  payload: unknown;
  metadata?: unknown;
}): BuiltSandboxModelAsset {
  const assetType = String(input?.assetType || '').trim() as SandboxModelAssetType;
  if (!SANDBOX_MODEL_ASSET_TYPES.includes(assetType)) {
    throw new Error('不支持的模型资产类型：' + String(input?.assetType || ''));
  }
  const payload = normalizeSandboxModelAssetPayload(assetType, input?.payload);
  const canonical = canonicalJson(payload);
  const byteSize = Buffer.byteLength(canonical, 'utf8');
  if (byteSize > SANDBOX_MODEL_ASSET_MAX_BYTES) {
    throw new Error('模型资产内容超过 24 MB 上限');
  }
  const metadata = sanitizeSandboxModelAssetMetadata(input?.metadata);
  const metadataBytes = Buffer.byteLength(JSON.stringify(metadata), 'utf8');
  if (metadataBytes > SANDBOX_MODEL_ASSET_MAX_METADATA_BYTES) {
    throw new Error('模型资产元数据超过 256 KB 上限');
  }
  const hash = sha256Hex(canonical);
  return {
    assetId: SANDBOX_MODEL_ASSET_ID_PREFIX + hash,
    assetType,
    schemaVersion: SANDBOX_MODEL_ASSET_SCHEMA_VERSION,
    version: 1,
    hash,
    byteSize,
    payload,
    metadata,
  };
}

export function isSandboxModelAssetRef(value: unknown): value is SandboxModelAssetRef {
  if (!isPlainObject(value)) return false;
  const assetId = String(value.assetId || '').trim();
  const hash = String(value.hash || '').trim();
  return Boolean(assetId) && /^[a-f0-9]{64}$/i.test(hash) && Number(value.version ?? 1) >= 1;
}

export function normalizeSandboxModelAssetRef(value: unknown): SandboxModelAssetRef | null {
  if (!isPlainObject(value)) return null;
  const assetId = String(value.assetId || '').trim();
  const hash = String(value.hash || '').trim().toLowerCase();
  if (!assetId || !/^[a-f0-9]{64}$/.test(hash)) return null;
  const version = Number.isFinite(Number(value.version)) && Number(value.version) > 0
    ? Math.floor(Number(value.version))
    : 1;
  return { assetId, hash, version };
}

export function isAssetBackedSnapshot(snapshot: unknown): boolean {
  if (!isPlainObject(snapshot)) return false;
  if (Number(snapshot.assetFormatVersion) === SANDBOX_MODEL_ASSET_SNAPSHOT_FORMAT_VERSION) return true;
  const models = Array.isArray(snapshot.models) ? snapshot.models : [];
  return models.some((model: any) => isPlainObject(model) && isSandboxModelAssetRef(model.assetRef));
}

/** 收集快照顶层资产清单与模型实例中的 assetRef，并校验冲突。 */
export function collectSnapshotAssetRefs(snapshot: unknown): {
  refs: SandboxModelAssetSnapshotRef[];
  issues: string[];
} {
  const issues: string[] = [];
  const byId = new Map<string, SandboxModelAssetSnapshotRef>();
  const register = (raw: unknown, source: string) => {
    const ref = normalizeSandboxModelAssetRef(raw);
    if (!ref) {
      issues.push(source + ' 的资产引用无效（缺少 assetId 或合法 hash）');
      return;
    }
    const rawType = isPlainObject(raw) && typeof raw.assetType === 'string' && raw.assetType.trim()
      ? raw.assetType.trim()
      : undefined;
    const existing = byId.get(ref.assetId);
    if (existing) {
      if (existing.hash !== ref.hash) {
        issues.push('资产 ' + ref.assetId + ' 在快照中出现不一致的哈希（' + existing.hash + ' / ' + ref.hash + '）');
      }
      if (rawType && existing.assetType && existing.assetType !== rawType) {
        issues.push('资产 ' + ref.assetId + ' 的类型不一致（' + existing.assetType + ' / ' + rawType + '）');
      }
      if (rawType && !existing.assetType) existing.assetType = rawType;
      return;
    }
    byId.set(ref.assetId, { ...ref, ...(rawType ? { assetType: rawType } : {}) });
  };
  if (!isPlainObject(snapshot)) return { refs: [], issues: ['快照不是对象'] };
  if (Array.isArray(snapshot.assets)) {
    snapshot.assets.forEach((entry, index) => register(entry, 'assets[' + index + ']'));
  } else if (snapshot.assets !== undefined) {
    issues.push('快照 assets 必须是数组');
  }
  const models = Array.isArray(snapshot.models) ? snapshot.models : [];
  for (const model of models) {
    if (!isPlainObject(model) || model.assetRef === undefined) continue;
    register(model.assetRef, 'models[' + String(model.id ?? '') + ']');
  }
  return { refs: Array.from(byId.values()).sort((a, b) => a.assetId.localeCompare(b.assetId)), issues };
}

/** 生成冻结资产清单（按 assetId 排序，去重）。 */
export function buildFrozenAssetManifest(refs: SandboxModelAssetSnapshotRef[]): SandboxModelAssetSnapshotRef[] {
  const byId = new Map<string, SandboxModelAssetSnapshotRef>();
  for (const ref of refs) {
    const normalized = normalizeSandboxModelAssetRef(ref);
    if (!normalized) throw new Error('无效的模型资产引用');
    const current = byId.get(normalized.assetId);
    if (current && current.hash !== normalized.hash) {
      throw new Error('同一资产出现不一致的哈希：' + normalized.assetId);
    }
    const assetType = typeof ref.assetType === 'string' && ref.assetType ? ref.assetType : current?.assetType;
    byId.set(normalized.assetId, { ...normalized, ...(assetType ? { assetType } : {}) });
  }
  return Array.from(byId.values()).sort((a, b) => a.assetId.localeCompare(b.assetId));
}

/** 发布前冻结清单：把模型中的 assetRef 合并进 assets 数组，供审核与首页复现。 */
export function freezeSnapshotAssetManifest(snapshot: Record<string, any>): Record<string, any> {
  if (!isAssetBackedSnapshot(snapshot)) return snapshot;
  const { refs, issues } = collectSnapshotAssetRefs(snapshot);
  if (issues.length) throw new Error(issues[0]);
  return {
    ...snapshot,
    assetFormatVersion: SANDBOX_MODEL_ASSET_SNAPSHOT_FORMAT_VERSION,
    assets: buildFrozenAssetManifest(refs),
  };
}
