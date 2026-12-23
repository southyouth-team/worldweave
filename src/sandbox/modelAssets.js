// 模型资产库（服务端全局共享、内容寻址去重、不可变）与场景实例运行时：
// - 新格式快照中每个场景实例用 assetRef { assetId, version } 引用一份模型资产；
// - 资产内容（recipe/serialized/procedural/glb）自包含，运行时不再依赖参考校园 v2 底景数据；
// - 实例仅保留自己的 id/name/transform/轻量覆盖（appearance/parameters/state）或独立 override object，
//   修改单个实例不会改动共享资产和其他实例。
import * as THREE from 'three'
import { createReferenceBuildingModel } from '../three/world/campus/referenceBuildingProceduralSource.js'
import { createReferenceSceneFeatureModel } from '../three/world/campus/referenceSceneFeatureProceduralSource.js'
import { buildReferenceSceneFeatureColliders } from '../three/world/campus/referenceSceneFeatureModelCore.js'
import { analyzeModelCollisionCompleteness } from '../three/sandbox/modelCollisionAnalyzer.js'
import { applyTextPlates } from '../three/sandbox/textPlateRuntime.js'

export const MODEL_ASSET_FORMAT_VERSION = 1
export const MODEL_ASSET_SNAPSHOT_VERSION = 5
export const MODEL_ASSET_TYPES = Object.freeze(['recipe', 'procedural', 'serialized', 'glb'])
export const MODEL_ASSET_BATCH_PATH = '/assets/sandbox-model-assets/batch'
export const MODEL_ASSET_ITEM_PATH = '/assets/sandbox-model-assets'

const DEFAULT_API_BASE = import.meta.env?.VITE_API_BASE_URL || 'http://localhost:3001/api/v1'
const assetCache = new Map() // assetId -> { hash, asset }
const PERSISTENT_ASSET_DB_NAME = 'worldweave-model-assets'
const PERSISTENT_ASSET_STORE_NAME = 'assets'

let defaultPersistentCache = null
let defaultPersistentCacheResolved = false
let persistentAssetDbPromise = null

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function cloneData(value) {
  if (value === undefined || value === null) return value
  return JSON.parse(JSON.stringify(value))
}

// 序列化资产（如校门）JSON 体积可达数 MB；structuredClone 比 JSON 往返快约 3 倍，
// 且不会因 JSON 序列化丢失特殊数值语义。不可用时回退 JSON 深拷贝。
function cloneSerializedObjectData(value) {
  if (value === undefined || value === null) return value
  if (typeof structuredClone === 'function') {
    try { return structuredClone(value) } catch { /* 回退 JSON */ }
  }
  return JSON.parse(JSON.stringify(value))
}

function openPersistentAssetDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  if (!persistentAssetDbPromise) {
    persistentAssetDbPromise = new Promise(resolve => {
      let request
      try {
        request = indexedDB.open(PERSISTENT_ASSET_DB_NAME, 1)
      } catch {
        resolve(null)
        return
      }
      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains(PERSISTENT_ASSET_STORE_NAME)) {
          db.createObjectStore(PERSISTENT_ASSET_STORE_NAME, { keyPath: 'assetId' })
        }
      }
      request.onsuccess = () => {
        const db = request.result
        db.onversionchange = () => {
          try { db.close() } catch { /* ignore */ }
          persistentAssetDbPromise = null
        }
        resolve(db)
      }
      request.onerror = () => resolve(null)
      request.onblocked = () => resolve(null)
    })
  }
  return persistentAssetDbPromise
}

// 内容寻址资产（assetId + hash 不可变）的本地持久缓存：重复访问时免去数 MB 的批量下载。
// 仅在浏览器 IndexedDB 可用时启用；任何异常都静默回退到网络请求。
function createDefaultPersistentAssetCache() {
  return {
    async getMany(assetIds) {
      const db = await openPersistentAssetDb()
      const result = new Map()
      if (!db || !Array.isArray(assetIds) || !assetIds.length) return result
      await new Promise(resolve => {
        let tx
        try {
          tx = db.transaction(PERSISTENT_ASSET_STORE_NAME, 'readonly')
        } catch {
          resolve()
          return
        }
        const store = tx.objectStore(PERSISTENT_ASSET_STORE_NAME)
        for (const assetId of assetIds) {
          try {
            const request = store.get(String(assetId))
            request.onsuccess = () => {
              const record = request.result
              if (record?.assetId && record.asset) result.set(String(record.assetId), record)
            }
          } catch { /* ignore single record */ }
        }
        tx.oncomplete = () => resolve()
        tx.onerror = () => resolve()
        tx.onabort = () => resolve()
      })
      return result
    },
    putMany(records) {
      if (!Array.isArray(records) || !records.length) return Promise.resolve()
      const write = async () => {
        const db = await openPersistentAssetDb()
        if (!db) return
        await new Promise(resolve => {
          let tx
          try {
            tx = db.transaction(PERSISTENT_ASSET_STORE_NAME, 'readwrite')
          } catch {
            resolve()
            return
          }
          try {
            const store = tx.objectStore(PERSISTENT_ASSET_STORE_NAME)
            for (const record of records) {
              if (record?.assetId && record.asset) store.put(record)
            }
          } catch { /* ignore */ }
          tx.oncomplete = () => resolve()
          tx.onerror = () => resolve()
          tx.onabort = () => resolve()
        })
      }
      // 延迟到空闲时机写入，避免阻塞首屏渲染关键路径。
      if (typeof requestIdleCallback === 'function') {
        requestIdleCallback(() => { void write() }, { timeout: 3000 })
        return Promise.resolve()
      }
      return new Promise(resolve => {
        setTimeout(() => { write().finally(resolve) }, 0)
      })
    },
  }
}

function resolvePersistentAssetCache(option) {
  if (option === false) return null
  if (option && typeof option === 'object') return option
  if (option === true || option === undefined) {
    if (!defaultPersistentCacheResolved) {
      defaultPersistentCacheResolved = true
      defaultPersistentCache = typeof indexedDB !== 'undefined' ? createDefaultPersistentAssetCache() : null
    }
    return defaultPersistentCache
  }
  return null
}

function normalizeApiBase(apiBase) {
  return String(apiBase || '').trim().replace(/\/+$/, '') || DEFAULT_API_BASE
}

/** 新格式（模型资产引用 + 场景实例）快照判定；旧格式快照继续保持兼容。 */
export function isAssetBackedSnapshot(snapshot) {
  if (!isPlainObject(snapshot)) return false
  if (Number(snapshot.assetFormatVersion) === MODEL_ASSET_FORMAT_VERSION) return true
  const models = Array.isArray(snapshot.models) ? snapshot.models : []
  return models.some(model => isPlainObject(model) && isPlainObject(model.assetRef))
}

export function normalizeModelAssetRef(value) {
  if (!isPlainObject(value)) return null
  const assetId = String(value.assetId || '').trim()
  const hash = String(value.hash || '').trim().toLowerCase()
  if (!assetId) return null
  if (hash && !/^[a-f0-9]{64}$/.test(hash)) return null
  const version = Number.isFinite(Number(value.version)) && Number(value.version) > 0
    ? Math.floor(Number(value.version))
    : 1
  return {
    assetId,
    ...(hash ? { hash } : {}),
    version,
    ...(typeof value.assetType === 'string' && value.assetType.trim() ? { assetType: value.assetType.trim() } : {}),
  }
}

export function collectSnapshotAssetRefs(snapshot) {
  const issues = []
  const byId = new Map()
  const register = (raw, source) => {
    const ref = normalizeModelAssetRef(raw)
    if (!ref) {
      issues.push(source + ' 的资产引用无效')
      return
    }
    const existing = byId.get(ref.assetId)
    if (existing) {
      if (ref.hash && existing.hash && existing.hash !== ref.hash) {
        issues.push('资产 ' + ref.assetId + ' 出现不一致的哈希')
      }
      if (ref.hash && !existing.hash) existing.hash = ref.hash
      if (ref.assetType && !existing.assetType) existing.assetType = ref.assetType
      return
    }
    byId.set(ref.assetId, { ...ref })
  }
  if (!isPlainObject(snapshot)) return { refs: [], issues: ['快照不是对象'] }
  if (Array.isArray(snapshot.assets)) {
    snapshot.assets.forEach((entry, index) => register(entry, 'assets[' + index + ']'))
  } else if (snapshot.assets !== undefined) {
    issues.push('快照 assets 必须是数组')
  }
  for (const model of Array.isArray(snapshot.models) ? snapshot.models : []) {
    if (!isPlainObject(model) || model.assetRef === undefined) continue
    register(model.assetRef, 'models[' + String(model.id ?? '') + ']')
  }
  return {
    refs: Array.from(byId.values()).sort((a, b) => a.assetId.localeCompare(b.assetId)),
    issues,
  }
}

/** 从场景实例列表生成冻结资产清单（供发布快照冻结版本与审核校验）。 */
export function buildAssetManifestFromModels(models, extraRefs = []) {
  const byId = new Map()
  const add = (raw) => {
    const ref = normalizeModelAssetRef(raw)
    if (!ref) return
    const existing = byId.get(ref.assetId)
    if (existing) {
      if (ref.hash && existing.hash && existing.hash !== ref.hash) {
        throw new Error('资产 ' + ref.assetId + ' 出现不一致的哈希')
      }
      if (ref.hash && !existing.hash) existing.hash = ref.hash
      if (ref.assetType && !existing.assetType) existing.assetType = ref.assetType
      return
    }
    byId.set(ref.assetId, {
      assetId: ref.assetId,
      ...(ref.hash ? { hash: ref.hash } : {}),
      version: ref.version,
      ...(ref.assetType ? { assetType: ref.assetType } : {}),
    })
  }
  for (const item of Array.isArray(extraRefs) ? extraRefs : []) add(item)
  for (const model of Array.isArray(models) ? models : []) {
    if (isPlainObject(model) && model.assetRef) add(model.assetRef)
  }
  return Array.from(byId.values()).sort((a, b) => a.assetId.localeCompare(b.assetId))
}

function readVector(value, fallback) {
  if (Array.isArray(value) && value.length >= 3) {
    return [0, 1, 2].map(index => (Number.isFinite(Number(value[index])) ? Number(value[index]) : fallback[index]))
  }
  if (isPlainObject(value)) {
    return ['x', 'y', 'z'].map((axis, index) => (Number.isFinite(Number(value[axis])) ? Number(value[axis]) : fallback[index]))
  }
  return fallback.slice()
}

/** 读取实例变换；兼容新格式 object:{position,rotation,scale}、旧数组位置与 Three JSON 根节点。 */
export function readInstanceTransform(entry) {
  const object = entry?.object
  const root = isPlainObject(object)
    ? (isPlainObject(object.object) ? object.object : object)
    : {}
  let rotation = root.rotation
  if (!rotation && Array.isArray(root.quaternion) && root.quaternion.length >= 4) {
    const quaternion = new THREE.Quaternion(
      Number(root.quaternion[0]) || 0,
      Number(root.quaternion[1]) || 0,
      Number(root.quaternion[2]) || 0,
      Number.isFinite(Number(root.quaternion[3])) ? Number(root.quaternion[3]) : 1,
    )
    const euler = new THREE.Euler().setFromQuaternion(quaternion, 'XYZ')
    rotation = [euler.x, euler.y, euler.z]
  }
  return {
    position: readVector(root.position ?? object?.position ?? entry?.position, [0, 0, 0]),
    rotation: readVector(rotation ?? object?.rotation ?? entry?.rotation, [0, 0, 0]),
    scale: readVector(root.scale ?? object?.scale ?? entry?.scale, [1, 1, 1]),
  }
}

export function applyInstanceTransform(model, entry) {
  if (!model) return model
  const transform = readInstanceTransform(entry)
  model.position.set(transform.position[0], transform.position[1], transform.position[2])
  model.rotation.set(transform.rotation[0], transform.rotation[1], transform.rotation[2])
  model.scale.set(transform.scale[0], transform.scale[1], transform.scale[2])
  model.updateMatrixWorld(true)
  return model
}

export function compactInstanceTransform(model) {
  if (!model) return { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }
  return {
    position: model.position.toArray().map(value => Number(Number(value).toFixed(6))),
    rotation: [model.rotation.x, model.rotation.y, model.rotation.z].map(value => Number(Number(value).toFixed(6))),
    scale: model.scale.toArray().map(value => Number(Number(value).toFixed(6))),
  }
}

/** 资产库公开批量读取（首页访客/编辑台共用），带内存缓存、IndexedDB 持久缓存与逐项校验。 */
export async function fetchModelAssets(refs, {
  apiBase = DEFAULT_API_BASE,
  fetchImpl = typeof fetch !== 'undefined' ? fetch : null,
  useCache = true,
  persistentCache = undefined,
} = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('当前环境不支持网络请求')
  const normalized = []
  for (const raw of Array.isArray(refs) ? refs : []) {
    const ref = normalizeModelAssetRef(raw)
    if (!ref || !ref.hash) continue
    normalized.push(ref)
  }
  const unique = new Map()
  for (const ref of normalized) {
    const existing = unique.get(ref.assetId)
    if (existing && existing.hash !== ref.hash) throw new Error('资产 ' + ref.assetId + ' 引用哈希不一致')
    unique.set(ref.assetId, existing ? { ...existing, assetType: existing.assetType || ref.assetType } : ref)
  }
  const result = new Map()
  const missing = []
  const pendingIds = []
  for (const [assetId, ref] of unique) {
    const cached = useCache ? assetCache.get(assetId) : null
    if (cached && cached.hash === ref.hash) {
      result.set(assetId, cached.asset)
      continue
    }
    pendingIds.push(assetId)
  }
  if (!pendingIds.length) return { assets: result, missing }
  const persistent = useCache ? resolvePersistentAssetCache(persistentCache) : null
  if (persistent && pendingIds.length) {
    try {
      const persisted = await persistent.getMany(pendingIds.slice())
      if (persisted && typeof persisted.forEach === 'function') {
        persisted.forEach((record, id) => {
          const assetId = String(id ?? record?.assetId ?? '')
          const ref = unique.get(assetId)
          if (!ref || !record?.asset || String(record.asset.assetId || '') !== ref.assetId) return
          const hash = String(record.hash || record.asset.hash || '').toLowerCase()
          if (hash !== ref.hash) return
          result.set(assetId, record.asset)
          assetCache.set(assetId, { hash, asset: record.asset })
        })
      }
    } catch {
      // 持久缓存损坏/不可用时静默回退网络。
    }
  }
  const networkPendingIds = pendingIds.filter(assetId => !result.has(assetId))
  if (!networkPendingIds.length) return { assets: result, missing }
  const base = normalizeApiBase(apiBase)
  let loaded = []
  try {
    const response = await fetchImpl(base + MODEL_ASSET_BATCH_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ ids: networkPendingIds }),
    })
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(payload?.message || ('模型资产读取失败：HTTP ' + response.status))
    loaded = Array.isArray(payload?.assets) ? payload.assets : []
    const reportedMissing = Array.isArray(payload?.missing) ? payload.missing.map(String) : []
    for (const id of reportedMissing) if (!missing.includes(id)) missing.push(id)
  } catch (error) {
    // 兼容旧后端或批量接口不可用：退回逐个 GET。
    const detail = error?.message || String(error)
    const recovered = []
    let recoveredAny = false
    for (const assetId of networkPendingIds) {
      try {
        const response = await fetchImpl(base + MODEL_ASSET_ITEM_PATH + '/' + encodeURIComponent(assetId), {
          headers: { Accept: 'application/json' },
        })
        if (!response.ok) {
          if (response.status === 404) {
            missing.push(assetId)
            continue
          }
          throw new Error('HTTP ' + response.status)
        }
        const payload = await response.json().catch(() => ({}))
        if (payload?.asset) {
          recovered.push(payload.asset)
          recoveredAny = true
        } else {
          missing.push(assetId)
        }
      } catch {
        if (!missing.includes(assetId)) missing.push(assetId)
      }
    }
    if (!recoveredAny && missing.length === networkPendingIds.length) {
      throw new Error(detail || '模型资产读取失败')
    }
    loaded = recovered
  }
  const freshlyLoaded = []
  for (const asset of loaded) {
    if (!isPlainObject(asset) || !asset.assetId) continue
    const ref = unique.get(String(asset.assetId))
    if (!ref) continue
    if (ref.hash && String(asset.hash || '').toLowerCase() !== ref.hash) {
      throw new Error('模型资产哈希不一致：' + ref.assetId)
    }
    result.set(ref.assetId, asset)
    const hash = String(asset.hash || '').toLowerCase()
    assetCache.set(ref.assetId, { hash, asset })
    freshlyLoaded.push({ assetId: ref.assetId, hash, asset })
  }
  if (persistent && freshlyLoaded.length) {
    try {
      const outcome = persistent.putMany(freshlyLoaded)
      if (outcome && typeof outcome.catch === 'function') outcome.catch(() => {})
    } catch {
      // 持久缓存写入失败不影响本次加载。
    }
  }
  for (const assetId of pendingIds) {
    if (!result.has(assetId) && !missing.includes(assetId)) missing.push(assetId)
  }
  return { assets: result, missing }
}

/** 读取快照所需资产；assets 可由调用方预注入（测试/离线）。 */
export async function loadSnapshotAssets(snapshot, {
  assets = null,
  apiBase = DEFAULT_API_BASE,
  fetchImpl = typeof fetch !== 'undefined' ? fetch : null,
  useCache = true,
  persistentCache = undefined,
  knownMissing = null,
} = {}) {
  const { refs, issues } = collectSnapshotAssetRefs(snapshot)
  if (issues.length) throw new Error(issues[0])
  const map = new Map()
  if (assets) {
    if (assets instanceof Map) {
      for (const [key, asset] of assets) if (asset) map.set(String(key), asset)
    } else if (Array.isArray(assets)) {
      for (const asset of assets) if (asset?.assetId) map.set(String(asset.assetId), asset)
    } else if (isPlainObject(assets)) {
      for (const [key, asset] of Object.entries(assets)) if (asset) map.set(String(key), asset)
    }
  }
  const missing = []
  const alreadyMissing = new Set(Array.isArray(knownMissing) ? knownMissing.map(String) : [])
  const toFetch = refs.filter(ref => {
    const asset = map.get(ref.assetId)
    if (!asset) {
      if (alreadyMissing.has(ref.assetId)) {
        if (!missing.includes(ref.assetId)) missing.push(ref.assetId)
        return false
      }
      return true
    }
    if (ref.hash && String(asset.hash || '').toLowerCase() !== ref.hash) {
      throw new Error('模型资产哈希不一致：' + ref.assetId)
    }
    return false
  })
  if (toFetch.length) {
    const fetched = await fetchModelAssets(toFetch, { apiBase, fetchImpl, useCache, persistentCache })
    for (const [id, asset] of fetched.assets) map.set(id, asset)
    for (const id of fetched.missing) missing.push(id)
  }
  return { assets: map, refs, missing }
}

export function clearModelAssetCache() {
  assetCache.clear()
}

// ---- 从资产构建模型实例 ----
function resolveTreeDimensions(asset, instance) {
  const scale = readInstanceTransform(instance).scale
  const crownRadius = Number(scale[0]) > 0 ? Number(scale[0]) : 1
  const height = Number(scale[1]) > 0 ? Number(scale[1]) : 1
  return { crownRadiusM: crownRadius, heightM: height }
}

/**
 * 树资产使用规范化 1×1 基准几何 + 实例 scale 缩放；碰撞声明需要按实际冠幅/树高重算，
 * 并换算到模型局部坐标（根节点会应用实例缩放），保证世界空间碰撞半径/高度与原树一致。
 */
export function applyTreeInstanceColliderManifest(model, { crownRadiusM, heightM } = {}) {
  if (!model?.userData) return null
  const crown = Number(crownRadiusM) > 0 ? Number(crownRadiusM) : 1
  const height = Number(heightM) > 0 ? Number(heightM) : 1
  const scale = model.scale || { x: 1, y: 1, z: 1 }
  const sx = Math.abs(Number(scale.x)) > 1e-6 ? Math.abs(Number(scale.x)) : 1
  const sy = Math.abs(Number(scale.y)) > 1e-6 ? Math.abs(Number(scale.y)) : 1
  const sz = Math.abs(Number(scale.z)) > 1e-6 ? Math.abs(Number(scale.z)) : 1
  const worldCollider = buildReferenceSceneFeatureColliders({ kind: 'tree' }, { crownRadius: crown, height })[0]
  if (!worldCollider) return null
  const collider = {
    ...worldCollider,
    center: {
      x: (Number(worldCollider.center?.x) || 0) / sx,
      y: (Number(worldCollider.center?.y) || 0) / sy,
      z: (Number(worldCollider.center?.z) || 0) / sz,
    },
    size: {
      x: (Number(worldCollider.size?.x) || 0) / sx,
      y: (Number(worldCollider.size?.y) || 0) / sy,
      z: (Number(worldCollider.size?.z) || 0) / sz,
    },
  }
  const manifest = isPlainObject(model.userData.proceduralModelCapabilityManifest)
    ? model.userData.proceduralModelCapabilityManifest
    : { version: 1, parameters: [], capabilities: {} }
  const capabilities = isPlainObject(manifest.capabilities) ? manifest.capabilities : {}
  const spatial = isPlainObject(capabilities.spatial) ? capabilities.spatial : {}
  model.userData.proceduralModelCapabilityManifest = {
    ...manifest,
    capabilities: {
      ...capabilities,
      spatial: { ...spatial, colliders: [collider] },
    },
  }
  return collider
}

function applyTreeAppearanceToRecipe(recipe, overrides = {}) {
  const appearance = isPlainObject(overrides?.appearance) ? overrides.appearance : {}
  const crownColor = appearance.crownColor || appearance.crownDarkColor || appearance.crownLightColor || null
  const next = { ...recipe }
  if (crownColor) {
    next.crownColor = crownColor
    next.crownDarkColor = crownColor
    next.crownLightColor = crownColor
  }
  if (appearance.trunkColor) next.trunkColor = appearance.trunkColor
  return next
}

function applyReferenceInstanceMetadata(model, asset, instance) {
  if (!model?.userData) model.userData = {}
  const info = isPlainObject(instance?.info) ? instance.info : {}
  const assetMeta = isPlainObject(asset?.metadata) ? asset.metadata : {}
  const featureId = info.featureId || assetMeta.featureId || model.userData.referenceFeatureId || null
  if (featureId) {
    model.userData.referenceFeatureId = String(featureId)
    model.userData.referenceFeatureName = String(info.name || model.userData.referenceFeatureName || featureId)
    const mode = info.mode === 'ai' ? 'ai' : (model.userData.referenceFeatureOverrideMode || 'converted')
    model.userData.referenceFeatureOverrideMode = mode
  }
  if (info && Object.keys(info).length) model.userData.referenceFeatureInfo = cloneData(info)
  if (isPlainObject(assetMeta.featureGeometry)) {
    model.userData.assetFeatureGeometry = cloneData(assetMeta.featureGeometry)
  }
  if (isPlainObject(assetMeta.indoorEntrance) && !model.userData.indoorEntrance) {
    model.userData.indoorEntrance = cloneData(assetMeta.indoorEntrance)
  }
  if (instance?.assetRef) {
    model.userData.assetRef = cloneData(instance.assetRef)
    model.userData.assetId = String(instance.assetRef.assetId || '')
  }
  if (asset?.assetType) model.userData.assetType = asset.assetType
  model.userData.assetInstance = true
  model.userData.assetInstanceOverride = Boolean(instance?.overrides?.object)
  const lightOverrides = {}
  for (const key of ['appearance', 'parameters', 'state', 'environmentOverrides']) {
    if (isPlainObject(instance?.overrides?.[key]) && Object.keys(instance.overrides[key]).length) {
      lightOverrides[key] = cloneData(instance.overrides[key])
    }
  }
  model.userData.assetInstanceOverrides = lightOverrides
  if (lightOverrides.state) {
    model.userData.worldState = { ...(model.userData.worldState || {}), ...cloneData(lightOverrides.state) }
  }
  if (lightOverrides.environmentOverrides) {
    model.userData.environmentOverrides = { ...(model.userData.environmentOverrides || {}), ...cloneData(lightOverrides.environmentOverrides) }
  }
  return model
}

function parseSerializedObject(THREE, objectJson, name) {
  if (!isPlainObject(objectJson)) throw new Error('serialized 资产缺少 object 数据')
  const loader = new THREE.ObjectLoader()
  const model = loader.parse(cloneSerializedObjectData(objectJson))
  if (!model?.isObject3D) throw new Error('serialized 资产无法还原为 Three.js 模型')
  if (name) model.name = name
  applyTextPlates(THREE, model)
  model.traverse(object => {
    if (object.isMesh) {
      object.castShadow = true
      object.receiveShadow = true
    }
  })
  return model
}

function attachBuildingRuntimeMetadata(model, asset, instance, recipe) {
  const name = String(instance?.name || model.name || '模型')
  const meta = isPlainObject(asset?.metadata) ? asset.metadata : {}
  const geometry = isPlainObject(meta.featureGeometry) ? meta.featureGeometry : null
  const footprintLocal = Array.isArray(geometry?.footprintLocal)
    ? geometry.footprintLocal
    : (Array.isArray(recipe?.footprint) ? recipe.footprint.map(point => ({ x: Number(point.x) || 0, z: -(Number(point.y) || 0) })) : [])
  const footprint = footprintLocal.length >= 3
    ? { mode: 'area', points: footprintLocal.map(point => ({ x: Number(point.x) || 0, z: Number(point.z) || 0 })) }
    : null
  const size = isPlainObject(geometry?.size) ? geometry.size : {}
  const buildingHeight = Number(recipe?.height) || Number(size.height) || 0
  const floorCount = Math.max(1, Number(recipe?.floors) || Number(size.floors) || 1)
  const floorHeight = Number(model.userData?.floorHeight) || (buildingHeight > 0 ? buildingHeight / floorCount : 3.6)
  model.userData = {
    ...(model.userData || {}),
    assetName: name,
    buildingId: String(instance?.info?.featureId || meta.featureId || ''),
    displayName: name,
    floorCount,
    buildingHeight,
    floorHeight,
    buildingTemplate: recipe?.template || null,
    roofStyle: recipe?.roofStyle || null,
    entranceEdgeIndex: recipe?.entranceEdgeIndex ?? null,
    rebuildOptions: {
      template: recipe?.template || '教学楼',
      floors: floorCount,
      height: buildingHeight,
      roofStyle: recipe?.roofStyle || 'flat',
      roofRise: Number(recipe?.roofRise) || 0,
      doorWidth: Number(recipe?.doorWidth) || 0.9,
      entranceEdgeIndex: recipe?.entranceEdgeIndex ?? null,
    },
    ...(footprint ? { sandboxFootprintPolygon: footprint } : {}),
    sandboxFootprintFit: {
      mode: 'area',
      width: Number(size.width) || Number(recipe?.width) || 0,
      depth: Number(size.depth) || Number(recipe?.depth) || 0,
      scaleX: 1,
      scaleZ: 1,
    },
    proceduralModelConfig: {
      protocol: 'threejs-procedural-v1',
      generator: 'reference-campus-model-asset',
      objectType: '独立 3D 模型',
      visualStyle: 'stylized',
      prompt: '参考校园模型资产（' + String(meta.template || recipe?.template || '建筑') + '）',
      sourceFeatureId: String(instance?.info?.featureId || meta.featureId || ''),
      sourceFeatureName: name,
      ...(footprint ? { footprint } : {}),
    },
    interactionRadius: Number(model.userData?.interactionRadius) || 4.5,
  }
  if (isPlainObject(meta.indoorEntrance)) {
    model.userData.indoorEntrance = cloneData(meta.indoorEntrance)
  }
  const collisionReport = analyzeModelCollisionCompleteness(model)
  model.userData.proceduralModelCollisionAnalysis = collisionReport
  return model
}

function attachSceneFeatureRuntimeMetadata(model, asset, instance) {
  const meta = isPlainObject(asset?.metadata) ? asset.metadata : {}
  const geometry = isPlainObject(meta.featureGeometry) ? meta.featureGeometry : null
  if (geometry?.size) {
    model.userData.sandboxFootprintFit = {
      mode: 'area',
      width: Number(geometry.size.width) || 0,
      depth: Number(geometry.size.depth) || 0,
      scaleX: 1,
      scaleZ: 1,
    }
  }
  if (!model.userData.proceduralModelCollisionAnalysis && !model.userData.referenceTreeProxy) {
    model.userData.proceduralModelCollisionAnalysis = analyzeModelCollisionCompleteness(model)
  }
  return model
}

/**
 * 同步构建一个实例模型（recipe / serialized / 实例 override 对象）。
 * procedural/glb 类型由 buildModelFromAssetAsync 异步构建。
 */
export function buildModelFromAsset(THREE, asset, instance, options = {}) {
  if (!asset || !isPlainObject(asset)) throw new Error('模型资产不存在')
  const assetType = String(asset.assetType || '')
  const payload = isPlainObject(asset.payload) ? asset.payload : {}
  const name = String(instance?.name || options.name || '')

  // 实例级完整覆盖：模型几何/材质以独立 override 对象为准，但仍保留 assetRef 共享关系。
  if (isPlainObject(instance?.overrides?.object)) {
    const model = parseSerializedObject(THREE, instance.overrides.object, name || '覆盖模型')
    applyInstanceTransform(model, instance)
    applyReferenceInstanceMetadata(model, asset, instance)
    return { model, treeProxy: false, assetRef: instance.assetRef || null }
  }

  if (assetType === 'recipe') {
    const recipeKind = String(payload.recipeKind || '')
    const sourceRecipe = isPlainObject(payload.recipe) ? cloneData(payload.recipe) : null
    if (!sourceRecipe) throw new Error('recipe 资产缺少 recipe 数据')
    const parameterOverrides = isPlainObject(instance?.overrides?.parameters) ? cloneData(instance.overrides.parameters) : {}
    if (recipeKind === 'building') {
      const model = createReferenceBuildingModel(sourceRecipe, parameterOverrides)
      if (name) model.name = name
      applyInstanceTransform(model, instance)
      attachBuildingRuntimeMetadata(model, asset, instance, sourceRecipe)
      applyReferenceInstanceMetadata(model, asset, instance)
      model.userData.assetRecipe = sourceRecipe
      return { model, treeProxy: false, assetRef: instance.assetRef || null }
    }
    if (recipeKind === 'tree') {
      const recipe = applyTreeAppearanceToRecipe(sourceRecipe, instance?.overrides)
      const transform = readInstanceTransform(instance)
      const dimensions = resolveTreeDimensions(asset, instance)
      const treeProxy = options.treeProxy !== false && !isPlainObject(instance?.overrides?.object)
      let model
      if (treeProxy) {
        model = createReferenceSceneFeatureModel(recipe, parameterOverrides, { treeProxy: true, lazySource: true })
        model.name = name || model.name
        applyInstanceTransform(model, instance)
      } else {
        model = createReferenceSceneFeatureModel(recipe, parameterOverrides, { treeProxy: false })
        model.name = name || model.name
        // 全量树模型使用规范化 1×1 基准几何，实例缩放通过根节点应用。
        applyInstanceTransform(model, instance)
      }
      // 碰撞声明按实例真实冠幅/树高重新计算（局部坐标随根节点缩放）。
      applyTreeInstanceColliderManifest(model, {
        crownRadiusM: dimensions.crownRadiusM,
        heightM: dimensions.heightM,
      })
      model.userData.treeCrownRadiusM = dimensions.crownRadiusM
      model.userData.treeHeightM = dimensions.heightM
      model.userData.proceduralModelConfig = {
        ...(model.userData.proceduralModelConfig || {}),
        generator: 'reference-campus-model-asset',
        sourceFeatureId: String(instance?.info?.featureId || ''),
        sourceFeatureName: name || model.name,
      }
      model.userData.referenceTreeDimensions = { ...dimensions }
      applyReferenceInstanceMetadata(model, asset, instance)
      model.userData.assetRecipe = recipe
      // transform.scale 已是实例缩放（树资产 1×1 基准），保留在 userData 便于序列化/物化。
      model.userData.assetTreeTransform = transform
      return { model, treeProxy, assetRef: instance.assetRef || null }
    }
    if (recipeKind === 'road' || recipeKind === 'area') {
      const model = createReferenceSceneFeatureModel(sourceRecipe, parameterOverrides)
      if (name) model.name = name
      applyInstanceTransform(model, instance)
      attachSceneFeatureRuntimeMetadata(model, asset, instance)
      applyReferenceInstanceMetadata(model, asset, instance)
      model.userData.assetRecipe = sourceRecipe
      return { model, treeProxy: false, assetRef: instance.assetRef || null }
    }
    throw new Error('不支持的 recipe 资产类型：' + recipeKind)
  }

  if (assetType === 'serialized') {
    const model = parseSerializedObject(THREE, payload.object, name || '已发布模型')
    applyInstanceTransform(model, instance)
    applyReferenceInstanceMetadata(model, asset, instance)
    return { model, treeProxy: false, assetRef: instance.assetRef || null }
  }

  if (assetType === 'glb') {
    throw Object.assign(new Error('GLB 资产需要异步加载'), { code: 'ASYNC_REQUIRED' })
  }
  if (assetType === 'procedural') {
    throw Object.assign(new Error('程序化源码资产需要异步执行'), { code: 'ASYNC_REQUIRED' })
  }
  throw new Error('不支持的模型资产类型：' + assetType)
}

/** 异步构建（支持 procedural/glb 资产类型；recipe/serialized 仍走同步构建）。 */
export async function buildModelFromAssetAsync(THREE, asset, instance, options = {}) {
  if (!asset || !isPlainObject(asset)) throw new Error('模型资产不存在')
  const assetType = String(asset.assetType || '')
  if (assetType !== 'procedural' && assetType !== 'glb') {
    return buildModelFromAsset(THREE, asset, instance, options)
  }
  const payload = isPlainObject(asset.payload) ? asset.payload : {}
  const name = String(instance?.name || options.name || '')
  if (assetType === 'procedural') {
    const { executeProceduralModel } = await import('../three/sandbox/executeProceduralModel.js')
    const legacyValues = isPlainObject(payload.parameterValues) ? cloneData(payload.parameterValues) : null
    const parameters = isPlainObject(instance?.overrides?.parameters)
      ? cloneData(instance.overrides.parameters)
      : (legacyValues && Object.keys(legacyValues).length ? legacyValues : undefined)
    const model = await executeProceduralModel(String(payload.sourceCode || payload.source || ''), {
      parameters,
      timeoutMs: 60000,
    })
    if (name) model.name = name
    applyInstanceTransform(model, instance)
    applyReferenceInstanceMetadata(model, asset, instance)
    if (!model.userData.assetRecipe && payload.parameters) {
      model.userData.proceduralModelParameters = cloneData(payload.parameters)
      model.userData.proceduralModelParameterValues = cloneData(payload.parameterValues || {})
    }
    if (payload.config) model.userData.proceduralModelConfig = { ...(model.userData.proceduralModelConfig || {}), ...cloneData(payload.config) }
    return { model, treeProxy: false, assetRef: instance.assetRef || null }
  }
  const { loadSandboxGlbModel } = await import('../components/sandbox/sandboxGlb.js')
  const glbPayload = isPlainObject(payload.sandboxGlb) ? payload.sandboxGlb : payload
  const loaded = await loadSandboxGlbModel({ ...glbPayload, name: name || glbPayload.originalName || 'GLB 模型' }, {
    apiBase: options.apiBase || DEFAULT_API_BASE,
  })
  const model = loaded.model
  if (name) model.name = name
  applyInstanceTransform(model, instance)
  applyReferenceInstanceMetadata(model, asset, instance)
  return { model, treeProxy: false, assetRef: instance.assetRef || null }
}

/**
 * 兼容旧格式快照里的完整 Object3D 模型条目（不含 assetRef，例如新格式快照中新增的普通模型）。
 */
export function buildModelFromLegacyEntry(THREE, entry) {
  if (!entry || !isPlainObject(entry.object)) throw new Error('模型条目缺少 object')
  const model = parseSerializedObject(THREE, entry.object, entry.name || '已保存模型')
  if (Array.isArray(entry.object.position) || isPlainObject(entry.object.position)) {
    applyInstanceTransform(model, entry)
  }
  return model
}

export { applyReferenceInstanceMetadata, parseSerializedObject }
