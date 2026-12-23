// 新格式（模型资产 + 场景实例）快照与引擎/首页/预览之间的运行时编排。
// 该模块只依赖资产构建逻辑与引擎公开方法，便于单测覆盖恢复关键路径。
import * as THREE from 'three'
import {
  MODEL_ASSET_FORMAT_VERSION,
  MODEL_ASSET_SNAPSHOT_VERSION,
  buildAssetManifestFromModels,
  buildModelFromAsset,
  buildModelFromAssetAsync,
  buildModelFromLegacyEntry,
  collectSnapshotAssetRefs,
  isAssetBackedSnapshot,
  loadSnapshotAssets,
  readInstanceTransform,
} from './modelAssets.js'
import {
  buildSandboxGlbSnapshotItem,
  extractSandboxGlbRef,
  getSandboxModelGlbRef,
  loadSandboxGlbSnapshotItems,
} from '../components/sandbox/sandboxGlb.js'

const DEFAULT_REFERENCE_MARGIN = 23.65
const DEFAULT_SPAWN = { x: -305, z: -193 }
const DEFAULT_GROUND = { campus: '#93ab7d', horizon: '#c6d5d1' }

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function finite(value, fallback) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

function boundsFromWorld(world) {
  const bounds = world?.bounds
  if (isPlainObject(bounds)
    && [bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ].every(value => Number.isFinite(Number(value)))
    && Number(bounds.maxX) > Number(bounds.minX)
    && Number(bounds.maxZ) > Number(bounds.minZ)) {
    return {
      minX: Number(bounds.minX),
      maxX: Number(bounds.maxX),
      minZ: Number(bounds.minZ),
      maxZ: Number(bounds.maxZ),
    }
  }
  const width = Math.max(20, finite(world?.chunkSize?.width, 54))
  const depth = Math.max(20, finite(world?.chunkSize?.depth, 42))
  const chunks = Array.isArray(world?.chunks) && world.chunks.length ? world.chunks : [{ x: 0, z: 0 }]
  const xs = chunks.map(chunk => finite(chunk.x, 0))
  const zs = chunks.map(chunk => finite(chunk.z, 0))
  return {
    minX: Math.min(...xs) * width - width / 2,
    maxX: Math.max(...xs) * width + width / 2,
    minZ: Math.min(...zs) * depth - depth / 2,
    maxZ: Math.max(...zs) * depth + depth / 2,
  }
}

/**
 * 从新格式快照解析出无底景资产场景所需的纯数据上下文（bounds/可行走范围/出生点/色调）。
 * 迁移快照会带 campusScene（由参考数据集精确计算）；缺失时从世界 bounds 推导。
 */
export function resolveCampusSceneContext(snapshot) {
  const world = snapshot?.world || null
  const stored = isPlainObject(snapshot?.campusScene) ? snapshot.campusScene : {}
  const worldBounds = boundsFromWorld(world)
  const contentBounds = isPlainObject(stored.contentBounds)
    ? {
        minX: finite(stored.contentBounds.minX, worldBounds.minX),
        maxX: finite(stored.contentBounds.maxX, worldBounds.maxX),
        minZ: finite(stored.contentBounds.minZ, worldBounds.minZ),
        maxZ: finite(stored.contentBounds.maxZ, worldBounds.maxZ),
      }
    : worldBounds
  const walkableBounds = isPlainObject(stored.walkableBounds)
    ? {
        minX: finite(stored.walkableBounds.minX, contentBounds.minX - DEFAULT_REFERENCE_MARGIN),
        maxX: finite(stored.walkableBounds.maxX, contentBounds.maxX + DEFAULT_REFERENCE_MARGIN),
        minZ: finite(stored.walkableBounds.minZ, contentBounds.minZ - DEFAULT_REFERENCE_MARGIN),
        maxZ: finite(stored.walkableBounds.maxZ, contentBounds.maxZ + DEFAULT_REFERENCE_MARGIN),
      }
    : {
        minX: contentBounds.minX - DEFAULT_REFERENCE_MARGIN,
        maxX: contentBounds.maxX + DEFAULT_REFERENCE_MARGIN,
        minZ: contentBounds.minZ - DEFAULT_REFERENCE_MARGIN,
        maxZ: contentBounds.maxZ + DEFAULT_REFERENCE_MARGIN,
      }
  const width = Math.max(20, contentBounds.maxX - contentBounds.minX)
  const depth = Math.max(20, contentBounds.maxZ - contentBounds.minZ)
  const worldUnitsPerPixel = finite(stored.worldUnitsPerPixel, 1) > 0 ? finite(stored.worldUnitsPerPixel, 1) : 1
  const worldUnitsPerMeter = finite(stored.worldUnitsPerMeter, 1) > 0 ? finite(stored.worldUnitsPerMeter, 1) : 1
  return {
    contentBounds,
    walkableBounds,
    spawn: {
      x: finite(stored.spawn?.x, DEFAULT_SPAWN.x),
      z: finite(stored.spawn?.z, DEFAULT_SPAWN.z),
    },
    worldUnitsPerPixel,
    worldUnitsPerMeter,
    isMetricReference: stored.isMetricReference !== false,
    worldWidth: width,
    worldDepth: depth,
    worldScale: finite(stored.worldScale, width / 150) || width / 150,
    mapBounds: isPlainObject(stored.mapBounds) ? stored.mapBounds : { left: 153, top: 49, right: 844, bottom: 466 },
    environment: isPlainObject(stored.environment) ? stored.environment : null,
    ground: {
      campus: stored.ground?.campus || DEFAULT_GROUND.campus,
      horizon: stored.ground?.horizon || DEFAULT_GROUND.horizon,
    },
  }
}

/** 从新格式快照的实例 info 构建只读要素索引（替代参考数据集 FeatureCollection）。 */
export function featureInfoIndexFromAssetSnapshot(snapshot) {
  const index = new Map()
  for (const model of Array.isArray(snapshot?.models) ? snapshot.models : []) {
    const info = model?.info
    if (!info?.featureId) continue
    const featureId = String(info.featureId)
    const normalized = {
      ...info,
      featureId,
      name: info.name || model.name || featureId,
      typeLabel: info.typeLabel || '模型',
      featureType: info.featureType || info.objectType || null,
      objectType: info.objectType || info.featureType || null,
      referenceData: info.referenceData !== false,
    }
    index.set(featureId, normalized)
  }
  return index
}

/** 构建新格式快照：模型实例引用资产，资产清单随快照冻结（供协作/发布复现）。 */
export function buildAssetBackedSnapshot({
  world,
  environment,
  models,
  campusScene = null,
  selectedModelId = null,
  savedAt = null,
  extraAssetRefs = [],
}) {
  const list = Array.isArray(models) ? models : []
  const assetManifest = buildAssetManifestFromModels(list, extraAssetRefs)
  const snapshot = {
    version: MODEL_ASSET_SNAPSHOT_VERSION,
    sceneType: 'campus-reference',
    assetFormatVersion: MODEL_ASSET_FORMAT_VERSION,
    world,
    savedAt: savedAt || new Date().toISOString(),
    environment,
    selectedModelId,
    assets: assetManifest,
    models: list,
  }
  if (isPlainObject(campusScene)) snapshot.campusScene = campusScene
  return snapshot
}

function serializeModelForAssetSnapshot(engine, id, name) {
  const model = engine?.getSandboxModel?.(id)
  if (!model) return null
  const serialized = engine.serializeSandboxModel?.(id)
  if (!serialized) return null
  if (serialized.assetRef && !serialized.object?.object && !serialized.object?.metadata) {
    const entry = {
      id: String(id),
      name: model.name || name || String(id),
      assetRef: serialized.assetRef,
      object: serialized.object || {},
    }
    if (serialized.overrides && Object.keys(serialized.overrides).length) entry.overrides = serialized.overrides
    if (serialized.info) entry.info = serialized.info
    return entry
  }
  // 兼容：引擎返回完整 Object3D JSON（普通模型或旧引用模型）。
  return { id: String(id), name: model.name || name || String(id), object: serialized }
}

/**
 * 从编辑器引擎当前场景生成新格式快照模型条目：
 * - 资产实例 -> 轻量实例条目（assetRef + transform + 实例级覆盖）；
 * - GLB -> 轻量 GLB 引用；
 * - 其他普通模型（程序化/内置素材/AI 新建）-> 完整 Object3D 条目，保持兼容。
 */
export function collectAssetSnapshotEntries(engine) {
  if (!engine) return []
  const list = engine.getSandboxModels?.() || []
  const entries = []
  for (const item of list) {
    const id = item?.id
    if (id === undefined || id === null) continue
    const model = engine.getSandboxModel?.(id)
    if (!model) continue
    if (model.userData?.assetInstance && model.userData?.assetRef) {
      const entry = serializeModelForAssetSnapshot(engine, id, item.name)
      if (entry) entries.push(entry)
      continue
    }
    const glbRef = getSandboxModelGlbRef(model)
    if (glbRef?.assetId) {
      entries.push(buildSandboxGlbSnapshotItem({
        id,
        name: model.name || item.name || String(id),
        model,
        ref: glbRef,
      }))
      continue
    }
    const serialized = engine.serializeSandboxModel?.(id) ?? model.toJSON?.()
    if (!serialized) continue
    if (serialized.assetRef && !serialized.object?.object && !serialized.object?.metadata) {
      const entry = {
        id: String(id),
        name: model.name || item.name || String(id),
        assetRef: serialized.assetRef,
        object: serialized.object || {},
      }
      if (serialized.overrides && Object.keys(serialized.overrides).length) entry.overrides = serialized.overrides
      if (serialized.info) entry.info = serialized.info
      entries.push(entry)
    } else {
      entries.push({ id: String(id), name: model.name || item.name || String(id), object: serialized })
    }
  }
  return entries
}

/**
 * 纯模型构建：把新格式快照条目批量还原为 THREE 模型（不依赖引擎，供预览/测试复用）。
 */
export async function createModelsFromAssetSnapshot(THREE_IMPL, snapshot, assetsInput, {
  apiBase = '',
  fetchImpl = typeof fetch !== 'undefined' ? fetch : null,
  treeProxy = true,
  onError = null,
  onProgress = null,
  onModelBuilt = null,
  yieldControl = null,
  yieldIntervalMs = 60,
  now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  knownMissingAssets = null,
  persistentCache = undefined,
} = {}) {
  const models = []
  const failures = []
  const items = Array.isArray(snapshot?.models) ? snapshot.models : []
  let assetMap = assetsInput
  let missingAssets = []
  if (isAssetBackedSnapshot(snapshot)) {
    const loaded = await loadSnapshotAssets(snapshot, {
      assets: assetsInput || null,
      apiBase,
      fetchImpl,
      knownMissing: knownMissingAssets,
      persistentCache,
    })
    assetMap = loaded.assets
    missingAssets = loaded.missing || []
  } else if (assetsInput && !(assetsInput instanceof Map) && !Array.isArray(assetsInput) && isPlainObject(assetsInput)) {
    assetMap = new Map(Object.entries(assetsInput))
  } else if (Array.isArray(assetsInput)) {
    assetMap = new Map(assetsInput.filter(asset => asset?.assetId).map(asset => [String(asset.assetId), asset]))
  }
  const map = assetMap instanceof Map ? assetMap : new Map()
  const total = items.length
  let processed = 0
  let lastYieldAt = now()
  const pushModel = (entry, item) => {
    models.push(entry)
    if (!onModelBuilt) return null
    return onModelBuilt(entry, item)
  }
  for (const item of items) {
    if (!item || item.id === undefined || item.id === null) {
      processed += 1
      onProgress?.({ phase: 'build', processed, total, id: null, name: '' })
      continue
    }
    try {
      if (item.assetRef) {
        const asset = map.get(String(item.assetRef.assetId))
        if (!asset) throw new Error('模型资产不存在：' + String(item.assetRef.assetId))
        const buildOptions = {
          apiBase,
          treeProxy,
          name: item.name || '',
        }
        // recipe/serialized 等同步资产直接构建，避免每个实例一次额外的 Promise 微任务。
        const assetType = String(asset.assetType || '')
        const built = assetType === 'procedural' || assetType === 'glb'
          ? await buildModelFromAssetAsync(THREE_IMPL, asset, item, buildOptions)
          : buildModelFromAsset(THREE_IMPL, asset, item, buildOptions)
        const pushed = pushModel({
          id: String(item.id),
          name: item.name || built.model.name || String(item.id),
          model: built.model,
          treeProxy: built.treeProxy === true,
          assetRef: item.assetRef,
          entry: item,
        }, item)
        if (pushed && typeof pushed.then === 'function') await pushed
      } else if (extractSandboxGlbRef(item)) {
        // GLB 由调用方使用现有异步加载器处理
      } else if (item.referenceModel) {
        throw new Error('旧格式 referenceModel 条目不能在没有参考底景数据时重建：' + String(item.id))
      } else if (item.object && (item.object.object || item.object.metadata || item.object.type)) {
        const model = buildModelFromLegacyEntry(THREE_IMPL, item)
        const pushed = pushModel({
          id: String(item.id),
          name: item.name || model.name || String(item.id),
          model,
          treeProxy: false,
          assetRef: null,
          entry: item,
        }, item)
        if (pushed && typeof pushed.then === 'function') await pushed
      }
    } catch (error) {
      failures.push({ id: String(item.id), name: item.name || String(item.id), error: error?.message || String(error), entry: item })
      onError?.(error, item)
    }
    processed += 1
    onProgress?.({
      phase: 'build',
      processed,
      total,
      id: String(item.id),
      name: item.name || '',
    })
    if (yieldControl && processed < total && now() - lastYieldAt >= yieldIntervalMs) {
      await yieldControl()
      lastYieldAt = now()
    }
  }
  return { models, failures, missingAssets }
}

/**
 * 把新格式快照恢复进引擎（首页与编辑台共用）：
 * - 恢复地块世界（15 块/bounds/可行走范围）；
 * - 清理当前模型后按实例顺序从资产重建模型（树使用共享 InstancedMesh 代理批渲染）；
 * - GLB 条目沿用现有异步加载。
 */
export async function restoreAssetSnapshotIntoEngine(engine, snapshot, {
  assets = null,
  missingAssets = null,
  apiBase = '',
  fetchImpl = typeof fetch !== 'undefined' ? fetch : null,
  clearExisting = true,
  onError = null,
  onProgress = null,
  yieldControl = null,
  yieldIntervalMs = 60,
  now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  persistentCache = undefined,
} = {}) {
  if (!engine) throw new Error('引擎尚未初始化')
  if (!isAssetBackedSnapshot(snapshot)) throw new Error('快照不是模型资产实例格式')
  const worldRestored = snapshot.world ? engine.restoreSandboxWorld?.(snapshot.world) : false
  if (snapshot.world && worldRestored === false) {
    console.warn('[ModelAssets] 世界区块恢复失败，保留当前世界设置')
  }
  if (clearExisting) {
    for (const item of [...(engine.getSandboxModels?.() || [])]) {
      engine.removeSandboxModel?.(String(item.id))
    }
  }
  const added = []
  const addFailures = []
  let hasRoadModel = false
  // 逐个实例「构建 → 加入引擎」，进度可单调反映已恢复数量；道路路口拼接在全部加入后统一重建一次。
  const addBuiltModel = (built) => {
    try {
      const transform = readInstanceTransform(built.entry)
      const registeredId = engine.addSandboxModel(built.model, {
        name: built.name,
        id: built.id,
        position: { x: transform.position[0], y: transform.position[1], z: transform.position[2] },
        select: false,
        deferCallback: true,
        deferRoadJunctionRebuild: true,
      })
      added.push(registeredId)
      if (built.model?.userData?.proceduralRoad || built.model?.userData?.referenceSceneFeatureKind === 'road') {
        hasRoadModel = true
      }
    } catch (error) {
      addFailures.push({ id: built.id, name: built.name, error: error?.message || String(error) })
      onError?.(error, built.entry)
    }
  }
  const built = await createModelsFromAssetSnapshot(THREE, snapshot, assets, {
    apiBase,
    fetchImpl,
    treeProxy: true,
    onError,
    onModelBuilt: addBuiltModel,
    onProgress: (progress) => {
      onProgress?.({
        ...progress,
        phase: 'restore',
        added: added.length,
        failed: addFailures.length,
      })
    },
    yieldControl,
    yieldIntervalMs,
    now,
    knownMissingAssets: missingAssets,
    persistentCache,
  })
  addFailures.unshift(...built.failures)
  const resolvedMissingAssets = built.missingAssets
  // 恢复 GLB 模型（旧格式兼容条目，不改格式）。
  const glbItems = (Array.isArray(snapshot.models) ? snapshot.models : []).filter(item => (
    item && !item.assetRef && extractSandboxGlbRef(item)
  ))
  if (glbItems.length) {
    const results = await loadSandboxGlbSnapshotItems(glbItems, { apiBase })
    for (const result of results) {
      if (!result.model) {
        addFailures.push({
          id: String(result.id || ''),
          name: String(result.item?.name || 'GLB 模型'),
          error: result.error?.message || String(result.error || 'GLB 加载失败'),
        })
        continue
      }
      try {
        const registeredId = engine.addSandboxModel(result.model, {
          name: result.model.name,
          id: result.id || undefined,
          position: {
            x: result.model.position.x,
            y: result.model.position.y,
            z: result.model.position.z,
          },
          select: false,
          deferCallback: true,
          deferRoadJunctionRebuild: true,
        })
        added.push(registeredId)
      } catch (error) {
        addFailures.push({ id: String(result.id || ''), name: result.model?.name || 'GLB 模型', error: error?.message || String(error) })
      }
    }
  }
  engine.rebuildReferenceTreeBatch?.()
  if (hasRoadModel) engine.rebuildSandboxRoadJunctions?.()
  engine.notifySandboxModelsChange?.()
  if (snapshot.selectedModelId) {
    const selected = engine.getSandboxModel?.(String(snapshot.selectedModelId))
    if (selected) engine.selectSandboxModel?.(String(snapshot.selectedModelId))
  } else {
    engine.selectSandboxModel?.(null)
  }
  return {
    restored: added.length,
    failures: addFailures,
    missingAssets: resolvedMissingAssets,
    worldRestored: worldRestored !== false,
  }
}
