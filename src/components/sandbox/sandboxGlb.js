// 沙盒 GLB 场景模型：上传校验、URL 解析、远端加载归一化与轻量快照引用。
// 原始 GLB 不转为程序化源码；只保存引用条目，恢复时按 assetId 从服务端异步加载。
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { createCapabilityControlDocument } from '../../three/sandbox/capabilityControl.js'
import {
  cloneSandboxObjectResources,
  disposeSandboxObjectResources,
} from '../../three/engine/sandboxModelLifecycle.js'

export const SANDBOX_GLB_MAX_BYTES = 30 * 1024 * 1024
export const SANDBOX_GLB_CONTENT_TYPE = 'model/gltf-binary'
export const SANDBOX_GLB_ID_PATTERN = /^sglb-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const SANDBOX_GLB_EDITS_VERSION = 1
export const SANDBOX_GLB_PRIMITIVE_SHAPES = ['box', 'cylinder', 'cone', 'sphere']

const API_V1_PREFIX = '/api/v1'
const SANDBOX_GLB_PATH = '/assets/sandbox-glb'

function positiveNumber(value) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : null
}

export function normalizeApiBase(apiBase) {
  return String(apiBase || '').trim().replace(/\/+$/, '')
}

export function buildSandboxGlbContentPath(assetId) {
  return `${API_V1_PREFIX}${SANDBOX_GLB_PATH}/${encodeURIComponent(String(assetId || ''))}/content`
}

/** 把相对 API 路径（如 /api/v1/assets/...）按当前 API base 解析为可加载 URL。 */
export function resolveApiPath(path, apiBase = '') {
  const target = String(path || '').trim()
  if (!target) return ''
  if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return target
  const base = normalizeApiBase(apiBase)
  if (!base) return target
  if (target === API_V1_PREFIX || target.startsWith(`${API_V1_PREFIX}/`)) {
    const apiIndex = base.indexOf(API_V1_PREFIX)
    if (apiIndex >= 0) return base.slice(0, apiIndex) + target
    return base + target.slice(API_V1_PREFIX.length)
  }
  if (target.startsWith('/')) {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(base)) {
      try {
        return new URL(target, `${base}/`).toString()
      } catch {
        return target
      }
    }
    return target
  }
  return `${base}/${target.replace(/^\/+/, '')}`
}

export function resolveSandboxGlbContentUrl(reference, { apiBase = '' } = {}) {
  const ref = typeof reference === 'string' ? { contentUrl: reference } : (reference || {})
  const raw = String(ref.contentUrl || ref.url || '').trim()
    || (ref.assetId ? buildSandboxGlbContentPath(ref.assetId) : '')
  return resolveApiPath(raw, apiBase)
}

export function validateSandboxGlbFile(file) {
  if (!file) return '请选择 .glb 文件'
  const name = String(file.name || '')
  if (!/\.glb$/i.test(name)) return '仅支持 .glb 单文件模型（不支持 .gltf 或压缩包）'
  const size = Number(file.size)
  if (!Number.isFinite(size) || size <= 0) return 'GLB 文件为空或大小无效'
  if (size > SANDBOX_GLB_MAX_BYTES) return 'GLB 文件不能超过 30 MB'
  return ''
}

export function formatSandboxGlbSize(bytes) {
  const value = Number(bytes)
  if (!Number.isFinite(value) || value <= 0) return '—'
  if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`
  if (value >= 1024) return `${Math.round(value / 1024)} KB`
  return `${value} B`
}

export function sandboxGlbDisplayName(originalName) {
  const base = String(originalName || '').replace(/\\/g, '/').split('/').pop() || ''
  const stripped = base.replace(/\.glb$/i, '').trim()
  return stripped || 'GLB 模型'
}

/** 从快照条目、上传响应或纯引用对象中提取 GLB 引用信息。 */
export function extractSandboxGlbRef(value) {
  if (!value || typeof value !== 'object') return null
  const nested = value.sandboxGlb && typeof value.sandboxGlb === 'object' ? value.sandboxGlb : null
  const source = nested || value
  const rawId = nested
    ? (nested.assetId ?? nested.id)
    : (value.assetId ?? value.sandboxGlbAssetId)
  const assetId = String(rawId || '').trim()
  if (!assetId) return null
  const originalName = String(
    nested
      ? (nested.originalName || nested.fileName || nested.name || '')
      : (value.originalName || value.fileName || value.sandboxGlbOriginalName || ''),
  ).trim()
  const contentUrl = String(
    nested
      ? (nested.contentUrl || nested.url || '')
      : (value.contentUrl || value.url || ''),
  ).trim() || buildSandboxGlbContentPath(assetId)
  const edits = compactSandboxGlbEdits(extractSandboxGlbEdits(value))
  return {
    assetId,
    originalName,
    contentUrl,
    sizeBytes: positiveNumber(nested ? nested.sizeBytes : value.sizeBytes),
    sha256: String((nested ? nested.sha256 : value.sha256) || '').trim(),
    edits: edits || null,
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function clampUnit(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return null
  return Math.min(1, Math.max(0, number))
}

export function normalizeGlbColor(value) {
  const text = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (!/^#[0-9a-f]{6}$/.test(text)) return null
  return text
}

function normalizeEditableVector(value, fallbackFill = 0) {
  if (Array.isArray(value)) {
    const numbers = [0, 1, 2].map((index) => Number(value[index]))
    return numbers.every(Number.isFinite) ? numbers : null
  }
  if (isPlainObject(value)) {
    const numbers = ['x', 'y', 'z'].map((axis) => Number(value[axis]))
    return numbers.every(Number.isFinite) ? numbers : null
  }
  return null
}

function normalizePositiveNumber(value, fallback, min = 0.02, max = 200) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, number))
}

function normalizeGlbAddition(raw) {
  if (!isPlainObject(raw)) return null
  const id = String(raw.id || '').trim().slice(0, 120)
  if (!id) return null
  const isCopy = raw.kind === 'copy' || Boolean(raw.sourcePartId)
  const entry = {
    id,
    kind: isCopy ? 'copy' : 'primitive',
    name: String(raw.name || '').trim().slice(0, 120) || id,
  }
  if (isCopy) {
    const sourcePartId = String(raw.sourcePartId || '').trim().slice(0, 200)
    if (!sourcePartId) return null
    entry.sourcePartId = sourcePartId
  } else {
    const shape = SANDBOX_GLB_PRIMITIVE_SHAPES.includes(raw.shape) ? raw.shape : 'box'
    entry.shape = shape
    const dims = isPlainObject(raw.dimensions) ? raw.dimensions : {}
    const sizeArray = Array.isArray(raw.size) ? raw.size : null
    const readDimension = (key, fallback, index = -1) => normalizePositiveNumber(
      raw[key] ?? dims[key] ?? (sizeArray && index >= 0 ? sizeArray[index] : undefined)
      ?? (sizeArray && sizeArray.length === 1 ? sizeArray[0] : undefined),
      fallback,
    )
    if (shape === 'box') {
      entry.dimensions = {
        width: readDimension('width', 1, 0),
        height: readDimension('height', 1, 1),
        depth: readDimension('depth', 1, 2),
      }
    } else if (shape === 'sphere') {
      entry.dimensions = { radius: readDimension('radius', 0.5, 0) }
    } else if (shape === 'cylinder') {
      const radius = readDimension('radius', 0.5, 0)
      entry.dimensions = {
        radiusTop: normalizePositiveNumber(raw.radiusTop ?? dims.radiusTop, radius),
        radiusBottom: normalizePositiveNumber(raw.radiusBottom ?? dims.radiusBottom, radius),
        height: normalizePositiveNumber(raw.height ?? dims.height ?? (sizeArray && sizeArray.length >= 2 ? sizeArray[1] : undefined), 1),
      }
    } else {
      const radius = readDimension('radius', normalizePositiveNumber(raw.radiusBottom ?? dims.radiusBottom, 0.5), 0)
      entry.dimensions = {
        radius,
        height: normalizePositiveNumber(raw.height ?? dims.height ?? (sizeArray && sizeArray.length >= 2 ? sizeArray[1] : undefined), 1),
      }
    }
  }
  for (const field of ['position', 'rotation', 'scale']) {
    if (raw[field] == null) continue
    const vector = normalizeEditableVector(raw[field])
    if (vector) entry[field] = vector
  }
  if (raw.hidden === true) entry.hidden = true
  if (raw.deleted === true) entry.deleted = true
  if (raw.blocksMovement === true) entry.blocksMovement = true
  const color = normalizeGlbColor(raw.color)
  if (color) entry.color = color
  for (const field of ['roughness', 'metalness', 'opacity']) {
    if (raw[field] == null) continue
    const value = clampUnit(raw[field])
    if (value !== null) entry[field] = value
  }
  return entry
}

/**
 * 规范化 GLB 编辑数据，始终返回完整结构：
 * {
 *   version: 1,
 *   parts: { [partId]: { hidden?: true, deleted?: true, position?: [x,y,z], rotation?: [x,y,z], scale?: [x,y,z] } },
 *   materials: { [materialId]: { color?: '#rrggbb', roughness?: 0..1, metalness?: 0..1, opacity?: 0..1 } },
 *   colliders: { bounds: boolean, parts: { [partId]: true } },
 *   additions: [{ id, kind: 'primitive'|'copy', name, shape?, dimensions?, sourcePartId?, position?, rotation?, scale?, hidden?, deleted?, blocksMovement?, color?, roughness?, metalness?, opacity? }],
 * }
 * 部件/材质 ID 都由 GLB 节点路径与材质名确定性生成，不依赖 Three.js 随机 uuid。
 * 整体模型始终是原 GLB（assetId）+ 此编辑层，不生成/替换 proceduralModelSource。
 */
export function normalizeSandboxGlbEdits(input) {
  const source = isPlainObject(input) ? input : {}
  const parts = {}
  if (isPlainObject(source.parts)) {
    for (const [rawId, raw] of Object.entries(source.parts)) {
      const id = String(rawId || '').trim()
      if (!id || !isPlainObject(raw)) continue
      const entry = {}
      if (raw.hidden === true) entry.hidden = true
      if (raw.deleted === true) entry.deleted = true
      for (const field of ['position', 'rotation', 'scale']) {
        if (raw[field] == null) continue
        const vector = normalizeEditableVector(raw[field])
        if (vector) entry[field] = vector
      }
      if (Object.keys(entry).length) parts[id] = entry
    }
  }
  const materials = {}
  if (isPlainObject(source.materials)) {
    for (const [rawId, raw] of Object.entries(source.materials)) {
      const id = String(rawId || '').trim()
      if (!id || !isPlainObject(raw)) continue
      const entry = {}
      const color = normalizeGlbColor(raw.color)
      if (color) entry.color = color
      for (const field of ['roughness', 'metalness', 'opacity']) {
        if (raw[field] == null) continue
        const value = clampUnit(raw[field])
        if (value !== null) entry[field] = value
      }
      if (Object.keys(entry).length) materials[id] = entry
    }
  }
  const rawColliders = isPlainObject(source.colliders) ? source.colliders : {}
  const bounds = rawColliders.bounds !== false
  const partColliders = {}
  if (isPlainObject(rawColliders.parts)) {
    for (const [rawId, enabled] of Object.entries(rawColliders.parts)) {
      const id = String(rawId || '').trim()
      if (id && enabled === true) partColliders[id] = true
    }
  }
  const additions = []
  const seenAdditionIds = new Set()
  if (Array.isArray(source.additions)) {
    for (const raw of source.additions.slice(0, 120)) {
      const addition = normalizeGlbAddition(raw)
      if (!addition || seenAdditionIds.has(addition.id)) continue
      seenAdditionIds.add(addition.id)
      additions.push(addition)
    }
  }
  return {
    version: SANDBOX_GLB_EDITS_VERSION,
    parts,
    materials,
    colliders: { bounds, parts: partColliders },
    additions,
  }
}

/** 把完整编辑状态压缩为写入快照/资产库的轻量结构；没有任何修改时返回 null。 */
export function compactSandboxGlbEdits(input) {
  const full = normalizeSandboxGlbEdits(input)
  const compact = {}
  if (Object.keys(full.parts).length) compact.parts = full.parts
  if (Object.keys(full.materials).length) compact.materials = full.materials
  const enabledParts = Object.keys(full.colliders.parts)
  if (full.colliders.bounds === false || enabledParts.length) {
    compact.colliders = { bounds: full.colliders.bounds !== false }
    if (enabledParts.length) {
      compact.colliders.parts = Object.fromEntries(enabledParts.map((id) => [id, true]))
    }
  }
  if (full.additions.length) compact.additions = full.additions
  if (!compact.parts && !compact.materials && !compact.colliders && !compact.additions) return null
  return { version: SANDBOX_GLB_EDITS_VERSION, ...compact }
}

export function extractSandboxGlbEdits(value) {
  if (!isPlainObject(value)) return null
  const nested = isPlainObject(value.sandboxGlb) ? value.sandboxGlb : null
  const raw = nested?.edits ?? value.edits ?? value.sandboxGlbEdits ?? null
  return isPlainObject(raw) ? raw : null
}

export function isSandboxGlbSnapshotItem(item) {
  if (!item || typeof item !== 'object') return false
  if (item.sandboxGlb && typeof item.sandboxGlb === 'object') return Boolean(extractSandboxGlbRef(item))
  return Boolean(item.sandboxGlbAssetId)
}

/** 从已加入场景的模型 userData 读取 GLB 引用；程序化/内置模型返回 null。 */
export function getSandboxModelGlbRef(model) {
  const data = model?.userData || {}
  const assetId = String(data.sandboxGlbAssetId || '').trim()
  if (!assetId) return null
  return {
    assetId,
    originalName: String(data.sandboxGlbOriginalName || '').trim(),
    contentUrl: buildSandboxGlbContentPath(assetId),
    sizeBytes: positiveNumber(data.sandboxGlbSizeBytes),
    sha256: String(data.sandboxGlbSha256 || '').trim(),
    edits: compactSandboxGlbEdits(data.sandboxGlbEdits) || null,
  }
}

function vectorFrom(value, fallback, fill = 0) {
  if (Array.isArray(value)) {
    return [0, 1, 2].map(index => {
      const number = Number(value[index])
      return Number.isFinite(number) ? number : (fallback?.[index] ?? fill)
    })
  }
  if (value && typeof value === 'object') {
    return [0, 1, 2].map(index => {
      const axis = ['x', 'y', 'z'][index]
      const number = Number(value[axis])
      return Number.isFinite(number) ? number : (fallback?.[index] ?? fill)
    })
  }
  return fallback ? [...fallback] : [fill, fill, fill]
}

/** 读取快照条目的根变换；兼容 Three.js Object3D.toJSON 包装与轻量 object 条目。 */
export function readSnapshotItemTransform(item) {
  const object = item?.object
  const root = object && typeof object === 'object' && !Array.isArray(object)
    ? (object.object && typeof object.object === 'object' && !Array.isArray(object.object) ? object.object : object)
    : {}
  return {
    position: vectorFrom(root.position ?? item?.position, [0, 0, 0]),
    rotation: vectorFrom(root.rotation ?? item?.rotation, [0, 0, 0]),
    scale: vectorFrom(root.scale ?? item?.scale, [1, 1, 1], 1),
  }
}

export function applySnapshotItemTransform(model, item) {
  if (!model) return model
  const transform = readSnapshotItemTransform(item)
  model.position.set(...transform.position)
  model.rotation.set(...transform.rotation)
  model.scale.set(...transform.scale)
  model.updateMatrixWorld(true)
  return model
}

export function buildSandboxGlbSnapshotItem({ id, name, model, ref }) {
  const assetId = String(ref?.assetId || '').trim()
  if (!assetId) throw new Error('GLB 模型缺少 assetId')
  const originalName = String(ref?.originalName || name || 'model.glb').trim()
  const itemName = String(name || sandboxGlbDisplayName(originalName)).trim() || 'GLB 模型'
  const position = model?.position ? [model.position.x, model.position.y, model.position.z] : [0, 0, 0]
  const rotation = model?.rotation ? [model.rotation.x, model.rotation.y, model.rotation.z] : [0, 0, 0]
  const scale = model?.scale ? [model.scale.x, model.scale.y, model.scale.z] : [1, 1, 1]
  const sizeBytes = positiveNumber(ref?.sizeBytes)
  const sha256 = String(ref?.sha256 || '').trim()
  const edits = compactSandboxGlbEdits(ref?.edits ?? model?.userData?.sandboxGlbEdits)
  return {
    id: String(id),
    name: itemName,
    object: { position, rotation, scale },
    sandboxGlb: {
      assetId,
      originalName,
      contentUrl: buildSandboxGlbContentPath(assetId),
      ...(sizeBytes ? { sizeBytes } : {}),
      ...(sha256 ? { sha256 } : {}),
      ...(edits ? { edits } : {}),
    },
  }
}

function roundMetric(value) {
  return Math.round((Number(value) || 0) * 1000) / 1000
}

function cleanGlbName(value, maxLength = 80) {
  const text = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''
  return text.replace(/[\/\\#]+/g, '_').slice(0, maxLength).trim()
}

function findSandboxGlbContent(root) {
  return root?.getObjectByName?.('sandbox-glb-content') || null
}

function computeSandboxGlbPartLocalBounds(node) {
  if (!node?.isObject3D) return null
  node.updateWorldMatrix(true, true)
  const inverse = new THREE.Matrix4().copy(node.matrixWorld).invert()
  const box = new THREE.Box3()
  const scratch = new THREE.Box3()
  const relative = new THREE.Matrix4()
  node.traverse(object => {
    if (!object.isMesh || !object.geometry) return
    if (!object.geometry.boundingBox) object.geometry.computeBoundingBox()
    const geometryBox = object.geometry.boundingBox
    if (!geometryBox || geometryBox.isEmpty()) return
    relative.multiplyMatrices(inverse, object.matrixWorld)
    scratch.copy(geometryBox).applyMatrix4(relative)
    box.union(scratch)
  })
  return box.isEmpty() ? null : box
}

/**
 * 按 glTF 节点层级生成稳定部件ID（节点名优先；缺失时用确定性的 part-N / group-N），
 * 并记录每个部件的原始局部变换、材质ID与局部 box 包围盒。
 * 所有标识只依赖 glTF 文件结构与名称，重载同一 GLB 后保持一致。
 */
function buildSandboxGlbStructure(root) {
  const content = findSandboxGlbContent(root)
  const gltfScene = content?.children?.find(child => child?.isObject3D) || null
  const empty = { parts: [], partDefaults: {}, materialDefaults: {}, partColliders: {} }
  if (!gltfScene) return empty
  root.updateWorldMatrix(true, true)

  let partOrdinal = 0
  let groupOrdinal = 0
  let materialOrdinal = 0
  const usedPartIds = new Set()
  const usedMaterialIds = new Set()
  const materialIdByObject = new Map()
  const siblingSegmentCounts = new Map()
  const partNameCounts = new Map()
  const partDefs = []
  const partNodes = new Map()
  const partDefaults = {}
  const materialDefaults = {}
  const partColliders = {}

  function nextMaterialId(material) {
    if (materialIdByObject.has(material)) return materialIdByObject.get(material)
    materialOrdinal += 1
    const base = cleanGlbName(material?.name) || `material-${materialOrdinal}`
    let id = base
    let suffix = 2
    while (usedMaterialIds.has(id)) {
      id = `${base}-${suffix}`
      suffix += 1
    }
    usedMaterialIds.add(id)
    materialIdByObject.set(material, id)
    materialDefaults[id] = {
      color: material?.color?.isColor && typeof material.color.getHexString === 'function'
        ? '#' + material.color.getHexString()
        : null,
      roughness: material?.roughness != null && Number.isFinite(Number(material.roughness))
        ? Number(material.roughness) : null,
      metalness: material?.metalness != null && Number.isFinite(Number(material.metalness))
        ? Number(material.metalness) : null,
      opacity: Number.isFinite(Number(material?.opacity)) ? Number(material.opacity) : 1,
      transparent: material?.transparent === true,
    }
    return id
  }

  function nextSegment(base, parentKey) {
    let counts = siblingSegmentCounts.get(parentKey)
    if (!counts) {
      counts = new Map()
      siblingSegmentCounts.set(parentKey, counts)
    }
    const used = counts.get(base) || 0
    counts.set(base, used + 1)
    return used === 0 ? base : `${base}-${used + 1}`
  }

  function registerPart(node, segments) {
    const path = segments.join('/')
    let id = path
    let suffix = 2
    while (usedPartIds.has(id)) {
      id = `${path}~${suffix}`
      suffix += 1
    }
    usedPartIds.add(id)
    node.userData = node.userData || {}
    node.userData.componentId = id
    const materials = Array.isArray(node.material) ? node.material : [node.material]
    const materialIds = materials.map(material => (material ? nextMaterialId(material) : null))
    node.userData.sandboxGlbMaterialIds = materialIds
    partNodes.set(id, node)
    const rawName = cleanGlbName(node.name)
    const fallbackName = segments[segments.length - 1] || `part-${partOrdinal}`
    let displayName = rawName || fallbackName
    const seen = partNameCounts.get(displayName) || 0
    partNameCounts.set(displayName, seen + 1)
    if (seen > 0) displayName = `${displayName} #${seen + 1}`
    partDefs.push({ id, name: displayName, materialIds: materialIds.filter(Boolean) })
    partDefaults[id] = {
      position: node.position.toArray(),
      rotation: [node.rotation.x, node.rotation.y, node.rotation.z],
      scale: node.scale.toArray(),
    }
  }

  function walk(node, parentSegments, parentKey) {
    const rawName = cleanGlbName(node.name)
    let base
    if (node.isMesh) {
      partOrdinal += 1
      base = rawName || `part-${partOrdinal}`
    } else {
      groupOrdinal += 1
      base = rawName || `group-${groupOrdinal}`
    }
    const segment = nextSegment(base, parentKey)
    const segments = [...parentSegments, segment]
    const pathKey = segments.join('/')
    if (node.isMesh) registerPart(node, segments)
    for (const child of node.children || []) {
      if (child?.isObject3D) walk(child, segments, pathKey)
    }
  }

  if (gltfScene.isMesh) {
    walk(gltfScene, [], '')
  } else {
    for (const child of gltfScene.children || []) {
      if (child?.isObject3D) walk(child, [], '')
    }
  }

  for (const part of partDefs) {
    const node = partNodes.get(part.id)
    const box = computeSandboxGlbPartLocalBounds(node)
    if (!box) continue
    const center = box.getCenter(new THREE.Vector3())
    const size = box.getSize(new THREE.Vector3())
    partColliders[part.id] = {
      id: `sandbox-glb-part:${part.id}`,
      targetPartId: part.id,
      shape: 'box',
      center: { x: roundMetric(center.x), y: roundMetric(center.y), z: roundMetric(center.z) },
      size: {
        x: Math.max(0.05, roundMetric(size.x)),
        y: Math.max(0.05, roundMetric(size.y)),
        z: Math.max(0.05, roundMetric(size.z)),
      },
    }
  }

  return { parts: partDefs, partDefaults, materialDefaults, partColliders }
}

function applyMaterialState(material, defaults, override) {
  if (!material) return
  const previousTransparent = material.transparent
  if (defaults && defaults.color && material.color?.set) material.color.set(defaults.color)
  if (defaults && defaults.roughness != null && 'roughness' in material) material.roughness = defaults.roughness
  if (defaults && defaults.metalness != null && 'metalness' in material) material.metalness = defaults.metalness
  if (defaults && defaults.opacity != null) material.opacity = defaults.opacity
  if (defaults && typeof defaults.transparent === 'boolean') material.transparent = defaults.transparent
  if (override) {
    if (override.color && material.color?.set) material.color.set(override.color)
    if (override.roughness != null && 'roughness' in material) material.roughness = override.roughness
    if (override.metalness != null && 'metalness' in material) material.metalness = override.metalness
    if (override.opacity != null) {
      material.opacity = override.opacity
      material.transparent = override.opacity < 0.999 || defaults?.transparent === true
    }
  }
  if (material.transparent !== previousTransparent) material.needsUpdate = true
}

function createPrimitiveAdditionNode(addition) {
  const dimensions = isPlainObject(addition.dimensions) ? addition.dimensions : {}
  let geometry
  if (addition.shape === 'cylinder') {
    geometry = new THREE.CylinderGeometry(
      normalizePositiveNumber(dimensions.radiusTop, 0.5),
      normalizePositiveNumber(dimensions.radiusBottom, 0.5),
      normalizePositiveNumber(dimensions.height, 1),
      24,
    )
  } else if (addition.shape === 'cone') {
    geometry = new THREE.ConeGeometry(
      normalizePositiveNumber(dimensions.radius, 0.5),
      normalizePositiveNumber(dimensions.height, 1),
      24,
    )
  } else if (addition.shape === 'sphere') {
    geometry = new THREE.SphereGeometry(normalizePositiveNumber(dimensions.radius, 0.5), 24, 16)
  } else {
    geometry = new THREE.BoxGeometry(
      normalizePositiveNumber(dimensions.width, 1),
      normalizePositiveNumber(dimensions.height, 1),
      normalizePositiveNumber(dimensions.depth, 1),
    )
  }
  const opacity = clampUnit(addition.opacity ?? 1) ?? 1
  const material = new THREE.MeshStandardMaterial({
    color: normalizeGlbColor(addition.color) || '#c9c4b8',
    roughness: clampUnit(addition.roughness ?? 0.65) ?? 0.65,
    metalness: clampUnit(addition.metalness ?? 0.05) ?? 0.05,
    opacity,
    transparent: opacity < 0.999,
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = addition.name || addition.id
  mesh.castShadow = true
  mesh.receiveShadow = true
  mesh.userData = {
    ...(mesh.userData || {}),
    componentId: addition.id,
    sandboxGlbAdditionId: addition.id,
    collisionPolicy: addition.blocksMovement === true ? 'required' : 'none',
  }
  return mesh
}

function applyAdditionMaterialToNode(node, addition) {
  if (!node?.traverse) return
  const color = normalizeGlbColor(addition.color)
  const roughness = addition.roughness != null ? clampUnit(addition.roughness) : null
  const metalness = addition.metalness != null ? clampUnit(addition.metalness) : null
  const opacity = addition.opacity != null ? clampUnit(addition.opacity) : null
  node.traverse(object => {
    if (!object.isMesh || !object.material) return
    const materials = Array.isArray(object.material) ? object.material : [object.material]
    for (const material of materials) {
      if (!material) continue
      const previousTransparent = material.transparent
      if (color && material.color?.set) material.color.set(color)
      if (roughness !== null && 'roughness' in material) material.roughness = roughness
      if (metalness !== null && 'metalness' in material) material.metalness = metalness
      if (opacity !== null) {
        material.opacity = opacity
        material.transparent = opacity < 0.999
      }
      if (material.transparent !== previousTransparent) material.needsUpdate = true
    }
  })
}

/**
 * 把规范化编辑数据应用到已归一化的 GLB 模型（主场景模型或编辑器预览克隆均可）。
 * 会先还原默认值再套用覆盖，保证撤销/撤销后还原时不会残留上一次材质或部件变换。
 * 同时同步 AI/手动新增部件（参数化几何体或复制部件），重建能力清单里的 box colliders
 * 与能力控制文档，供现有空间运行时复用。整体模型仍以原 GLB 为本体。
 */
export function applySandboxGlbEditsToModel(root, editsInput) {
  const full = normalizeSandboxGlbEdits(editsInput)
  if (!root?.isObject3D) return full
  const userData = root.userData || (root.userData = {})
  const partDefs = Array.isArray(userData.sandboxGlbParts) ? userData.sandboxGlbParts : []
  const partDefaults = isPlainObject(userData.sandboxGlbPartDefaults) ? userData.sandboxGlbPartDefaults : {}
  const materialDefaults = isPlainObject(userData.sandboxGlbMaterialDefaults) ? userData.sandboxGlbMaterialDefaults : {}

  const partNodes = new Map()
  root.traverse(object => {
    const id = object.userData?.componentId
    if (id != null) partNodes.set(String(id), object)
  })
  for (const part of partDefs) {
    const node = partNodes.get(part.id)
    if (!node) continue
    const defaults = partDefaults[part.id]
    const override = full.parts[part.id]
    if (defaults) {
      if (Array.isArray(defaults.position)) node.position.fromArray(defaults.position)
      if (Array.isArray(defaults.rotation)) node.rotation.set(defaults.rotation[0], defaults.rotation[1], defaults.rotation[2])
      if (Array.isArray(defaults.scale)) node.scale.fromArray(defaults.scale)
    }
    if (override?.position) node.position.fromArray(override.position)
    if (override?.rotation) node.rotation.set(override.rotation[0], override.rotation[1], override.rotation[2])
    if (override?.scale) node.scale.fromArray(override.scale)
    node.visible = override?.hidden !== true && override?.deleted !== true
  }

  const appliedMaterials = new Set()
  root.traverse(object => {
    if (!object.isMesh) return
    const ids = Array.isArray(object.userData?.sandboxGlbMaterialIds) ? object.userData.sandboxGlbMaterialIds : []
    if (!ids.length) return
    const materials = Array.isArray(object.material) ? object.material : [object.material]
    materials.forEach((material, slot) => {
      const id = ids[slot]
      if (!material || !id || appliedMaterials.has(material)) return
      appliedMaterials.add(material)
      applyMaterialState(material, materialDefaults[id] || null, full.materials[id] || null)
    })
  })

  // 同步编辑层新增部件：AI 直接编辑 GLB 时新增的参数化几何体与复制部件也保存在 edits.additions。
  const existingAdditionNodes = new Map()
  root.traverse(object => {
    const additionId = object.userData?.sandboxGlbAdditionId
    if (additionId != null && !existingAdditionNodes.has(String(additionId))) {
      existingAdditionNodes.set(String(additionId), object)
    }
  })
  const keepAdditionIds = new Set(full.additions.map(addition => addition.id))
  for (const [additionId, node] of existingAdditionNodes) {
    if (keepAdditionIds.has(additionId)) continue
    node.parent?.remove(node)
    disposeSandboxObjectResources(node)
  }
  const additionNodes = new Map()
  function findPartNode(id) {
    if (partNodes.has(id)) return partNodes.get(id)
    if (additionNodes.has(id)) return additionNodes.get(id)
    let found = null
    root.traverse(object => {
      if (!found && String(object.userData?.componentId ?? '') === id) found = object
    })
    return found
  }
  for (const addition of full.additions) {
    let node = existingAdditionNodes.get(addition.id) || null
    if (!node) {
      if (addition.kind === 'copy') {
        const sourceNode = findPartNode(addition.sourcePartId)
        if (!sourceNode?.parent) continue
        node = cloneSandboxObjectResources(sourceNode)
        node.traverse(object => {
          if (object === node) return
          if (object.userData) {
            delete object.userData.componentId
            delete object.userData.sandboxGlbAdditionId
          }
        })
        node.traverse(object => { if (object.userData) delete object.userData.sandboxGlbMaterialIds })
        node.userData = {
          ...(node.userData || {}),
          componentId: addition.id,
          sandboxGlbAdditionId: addition.id,
          collisionPolicy: addition.blocksMovement === true ? 'required' : 'none',
        }
        node.name = addition.name || sourceNode.name || addition.id
        sourceNode.parent.add(node)
      } else {
        node = createPrimitiveAdditionNode(addition)
        root.add(node)
      }
    }
    additionNodes.set(addition.id, node)
    const position = Array.isArray(addition.position) ? addition.position : [0, 0, 0]
    const rotation = Array.isArray(addition.rotation) ? addition.rotation : [0, 0, 0]
    const scale = Array.isArray(addition.scale) ? addition.scale : [1, 1, 1]
    node.position.fromArray(position)
    node.rotation.set(rotation[0], rotation[1], rotation[2])
    node.scale.fromArray(scale)
    node.visible = addition.hidden !== true && addition.deleted !== true
    if (addition.name) node.name = addition.name
    node.userData = {
      ...(node.userData || {}),
      componentId: addition.id,
      sandboxGlbAdditionId: addition.id,
      collisionPolicy: addition.blocksMovement === true ? 'required' : 'none',
    }
    applyAdditionMaterialToNode(node, addition)
  }

  const deletedBaseIds = new Set(
    partDefs.filter(part => full.parts[part.id]?.deleted === true).map(part => part.id),
  )
  const colliderDefs = isPlainObject(userData.sandboxGlbColliderDefs) ? userData.sandboxGlbColliderDefs : null
  const colliders = []
  if (colliderDefs) {
    if (isPlainObject(colliderDefs.bounds)) {
      colliders.push({ ...colliderDefs.bounds, blocksMovement: full.colliders.bounds !== false })
    }
    const partColliderDefs = isPlainObject(colliderDefs.parts) ? colliderDefs.parts : {}
    for (const part of partDefs) {
      if (deletedBaseIds.has(part.id)) continue
      const def = partColliderDefs[part.id]
      if (!def) continue
      colliders.push({ ...def, blocksMovement: full.colliders.parts[part.id] === true })
    }
  }
  for (const addition of full.additions) {
    if (addition.blocksMovement !== true || addition.deleted === true || addition.hidden === true) continue
    const node = additionNodes.get(addition.id)
    const box = computeSandboxGlbPartLocalBounds(node)
    if (!box) continue
    const center = box.getCenter(new THREE.Vector3())
    const size = box.getSize(new THREE.Vector3())
    colliders.push({
      id: `sandbox-glb-addition:${addition.id}`,
      targetPartId: addition.id,
      shape: 'box',
      center: { x: roundMetric(center.x), y: roundMetric(center.y), z: roundMetric(center.z) },
      size: {
        x: Math.max(0.05, roundMetric(size.x)),
        y: Math.max(0.05, roundMetric(size.y)),
        z: Math.max(0.05, roundMetric(size.z)),
      },
      blocksMovement: true,
    })
  }
  if (colliderDefs || full.additions.length) {
    const manifest = {
      version: 1,
      parameters: [],
      capabilities: { spatial: { colliders } },
    }
    root.userData = {
      ...root.userData,
      proceduralModelCapabilityManifest: manifest,
      proceduralModelCapabilityControlDocument: createCapabilityControlDocument({ manifest }),
      proceduralModelParts: [
        ...partDefs.map(part => ({
          id: part.id,
          name: part.name,
          materialIds: Array.isArray(part.materialIds) ? [...part.materialIds] : [],
        })),
        ...full.additions.filter(addition => addition.deleted !== true).map(addition => ({
          id: addition.id,
          name: addition.name,
          kind: addition.kind,
          ...(addition.shape ? { shape: addition.shape } : {}),
        })),
      ],
      sandboxGlbEdits: full,
    }
  } else {
    root.userData = { ...root.userData, sandboxGlbEdits: full }
  }
  root.updateMatrixWorld(true)
  return full
}

/**
 * 保留 glTF 米制尺寸，并把包围盒 XZ 中心对齐到局部原点、底面最低点落到 y=0。
 * 同时附带整模包围盒 Box 碰撞声明（锚点独立节点，默认开启）与按部件生成的 box
 * 碰撞声明（默认关闭，可在 GLB 编辑工作台逐个开启），复用现有 manifest 碰撞管线。
 */
export function normalizeSandboxGlbObject(scene, { name = '', markers = {}, edits = null } = {}) {
  if (!scene?.isObject3D) throw new Error('GLB 文件没有可渲染的场景')
  scene.updateMatrixWorld(true)
  const bounds = new THREE.Box3().setFromObject(scene)
  if (bounds.isEmpty()) throw new Error('GLB 文件没有可渲染的几何体')
  const content = new THREE.Group()
  content.name = 'sandbox-glb-content'
  content.add(scene)

  const size = bounds.getSize(new THREE.Vector3())
  const center = bounds.getCenter(new THREE.Vector3())
  content.position.set(-center.x, -bounds.min.y, -center.z)

  const root = new THREE.Group()
  root.name = name || 'GLB 模型'
  root.add(content)

  const boundsAnchor = new THREE.Object3D()
  boundsAnchor.name = 'sandbox-glb-bounds'
  boundsAnchor.userData.componentId = 'sandbox-glb-bounds'
  boundsAnchor.userData.collisionPolicy = 'required'
  root.add(boundsAnchor)

  const colliderSize = {
    x: Math.max(0.05, Number.isFinite(size.x) ? size.x : 0.05),
    y: Math.max(0.05, Number.isFinite(size.y) ? size.y : 0.05),
    z: Math.max(0.05, Number.isFinite(size.z) ? size.z : 0.05),
  }
  const boundsCollider = {
    id: 'sandbox-glb-bounds',
    targetPartId: 'sandbox-glb-bounds',
    shape: 'box',
    center: { x: 0, y: colliderSize.y / 2, z: 0 },
    size: colliderSize,
    blocksMovement: true,
  }

  root.userData = {
    ...(root.userData || {}),
    ...markers,
    sandboxGlbNormalizedBounds: {
      width: roundMetric(size.x),
      height: roundMetric(size.y),
      depth: roundMetric(size.z),
    },
    proceduralModelCapabilityManifest: {
      version: 1,
      parameters: [],
      capabilities: {
        spatial: {
          colliders: [boundsCollider],
        },
      },
    },
  }
  root.traverse(object => {
    if (object.isMesh) {
      object.castShadow = true
      object.receiveShadow = true
    }
  })
  root.updateMatrixWorld(true)
  const structure = buildSandboxGlbStructure(root)
  root.userData = {
    ...root.userData,
    sandboxGlbParts: structure.parts,
    sandboxGlbPartDefaults: structure.partDefaults,
    sandboxGlbMaterialDefaults: structure.materialDefaults,
    sandboxGlbColliderDefs: { bounds: boundsCollider, parts: structure.partColliders },
  }
  applySandboxGlbEditsToModel(root, edits)
  root.updateMatrixWorld(true)
  return root
}

/**
 * 从服务端 content URL 加载 GLB 并归一化为沙盒模型根节点。
 * input 可以是快照条目（带 name/object 变换）或上传响应引用。
 */
export async function loadSandboxGlbModel(input, { apiBase = '', loader = null } = {}) {
  const ref = extractSandboxGlbRef(input)
  if (!ref?.assetId) throw new Error('GLB 模型引用缺少 assetId')
  if (!SANDBOX_GLB_ID_PATTERN.test(ref.assetId)) throw new Error('GLB 资源 ID 无效')
  const url = resolveSandboxGlbContentUrl(ref, { apiBase })
  if (!url) throw new Error('GLB 资源地址无效')

  const gltfLoader = loader || new GLTFLoader()
  let gltf
  try {
    gltf = await gltfLoader.loadAsync(url)
  } catch (error) {
    throw new Error('GLB 模型加载失败：' + (error?.message || '文件不存在或已损坏'))
  }
  const scene = gltf?.scene
    || (Array.isArray(gltf?.scenes) ? gltf.scenes[0] : null)
    || (gltf?.isObject3D ? gltf : null)
  if (!scene?.isObject3D) throw new Error('GLB 文件没有可渲染的场景')

  const originalName = ref.originalName || `${sandboxGlbDisplayName(input?.name || 'model')}.glb`
  const displayName = String(input?.name || '').trim() || sandboxGlbDisplayName(originalName)
  const markers = {
    sandboxGlbAssetId: ref.assetId,
    sandboxGlbAssetUrl: url,
    sandboxGlbOriginalName: originalName,
    sandboxGlbContentPath: buildSandboxGlbContentPath(ref.assetId),
    ...(ref.sizeBytes ? { sandboxGlbSizeBytes: ref.sizeBytes } : {}),
    ...(ref.sha256 ? { sandboxGlbSha256: ref.sha256 } : {}),
  }
  const edits = extractSandboxGlbEdits(input)
  const model = normalizeSandboxGlbObject(scene, { name: displayName, markers, edits })
  applySnapshotItemTransform(model, input)
  return { model, assetId: ref.assetId, url, originalName, name: displayName }
}

/**
 * 批量加载快照中的 GLB 条目。单个条目失败会以 error 返回，不影响其它条目恢复。
 */
export async function loadSandboxGlbSnapshotItems(items, { apiBase = '', loader = null } = {}) {
  const list = Array.isArray(items) ? items : []
  return Promise.all(list.map(async item => {
    try {
      const loaded = await loadSandboxGlbModel(item, { apiBase, loader })
      return { id: String(item?.id ?? ''), item, ...loaded, error: null }
    } catch (error) {
      return { id: String(item?.id ?? ''), item, model: null, error }
    }
  }))
}

function extractServerMessage(payload, status) {
  const message = payload?.message
  if (Array.isArray(message)) return message.filter(Boolean).join('；')
  if (typeof message === 'string' && message.trim()) return message.trim()
  if (status === 413) return 'GLB 文件不能超过 30 MB'
  return ''
}

export async function uploadSandboxGlbFile(file, { apiBase = '', devUserId = '', fetchImpl = fetch } = {}) {
  const validationError = validateSandboxGlbFile(file)
  if (validationError) throw new Error(validationError)
  if (typeof FormData === 'undefined') throw new Error('当前环境不支持文件上传')
  const form = new FormData()
  form.append('file', file, file.name)
  const base = normalizeApiBase(apiBase) || API_V1_PREFIX
  const headers = {}
  if (devUserId) headers['X-Dev-User-Id'] = devUserId
  let response
  try {
    response = await fetchImpl(`${base}${SANDBOX_GLB_PATH}`, {
      method: 'POST',
      credentials: 'include',
      headers,
      body: form,
    })
  } catch (error) {
    throw new Error('GLB 上传失败：网络请求失败（' + (error?.message || '未知错误') + '）')
  }
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    const detail = extractServerMessage(payload, response.status)
    throw new Error(detail || `GLB 上传失败：HTTP ${response.status}`)
  }
  const assetId = String(payload?.assetId || payload?.id || '').trim()
  if (!assetId) throw new Error('GLB 上传响应缺少 assetId')
  return {
    assetId,
    originalName: String(payload?.originalName || payload?.fileName || file.name || 'model.glb'),
    sizeBytes: positiveNumber(payload?.sizeBytes) || Number(file.size) || 0,
    sha256: String(payload?.sha256 || ''),
    contentType: String(payload?.contentType || SANDBOX_GLB_CONTENT_TYPE),
    createdAt: String(payload?.createdAt || ''),
    contentUrl: String(payload?.contentUrl || buildSandboxGlbContentPath(assetId)),
  }
}
