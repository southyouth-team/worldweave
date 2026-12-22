// 沙盒 GLB 场景模型：上传校验、URL 解析、远端加载归一化与轻量快照引用。
// 原始 GLB 不转为程序化源码；只保存引用条目，恢复时按 assetId 从服务端异步加载。
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

export const SANDBOX_GLB_MAX_BYTES = 30 * 1024 * 1024
export const SANDBOX_GLB_CONTENT_TYPE = 'model/gltf-binary'
export const SANDBOX_GLB_ID_PATTERN = /^sglb-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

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
  return {
    assetId,
    originalName,
    contentUrl,
    sizeBytes: positiveNumber(nested ? nested.sizeBytes : value.sizeBytes),
    sha256: String((nested ? nested.sha256 : value.sha256) || '').trim(),
  }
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
    },
  }
}

function roundMetric(value) {
  return Math.round((Number(value) || 0) * 1000) / 1000
}

/**
 * 保留 glTF 米制尺寸，并把包围盒 XZ 中心对齐到局部原点、底面最低点落到 y=0。
 * 同时附带一个按真实包围盒生成的 Box 碰撞声明（锚点独立节点），让玩家移动阻挡
 * 与现有沙盒模型的 manifest 碰撞管线一致，同时不阻止静态合批处理 GLB 子网格。
 */
export function normalizeSandboxGlbObject(scene, { name = '', markers = {} } = {}) {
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
          colliders: [{
            id: 'sandbox-glb-bounds',
            targetPartId: 'sandbox-glb-bounds',
            shape: 'box',
            center: { x: 0, y: colliderSize.y / 2, z: 0 },
            size: colliderSize,
            blocksMovement: true,
          }],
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
  const model = normalizeSandboxGlbObject(scene, { name: displayName, markers })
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
