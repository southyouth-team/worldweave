// 参考校园 v2（1 世界单位 = 1 m）作为沙盒底景时的世界描述。
// 参考校园约 1600×1010 m，不能沿用 54×42 的空白沙盒单块地面，也不能按 54 m 细分出数百上千块；
// 这里按「5 列 × 3 行」粗粒度地块网格覆盖校园内容包络（约 320×337 m/块，共 15 块）：
// - 供沙盒「世界空间 / 地块管理」面板显示真实世界尺寸与粗粒度地块；
// - 供协作快照与地块编辑锁按粗粒度区域分组模型（模型 key 由 chunkSize 计算）；
// - 初始参考地块（由 contentBounds 生成，真实校园为 15 块）与扩建地块统一按占用判断回收，
//   仅锚点 (0,0) 始终保留；
// - 参考地块四邻可继续单块扩建空地块（共用同一 chunkSize 与整数网格）；
// - bounds 始终按现存地块的范围重算，回收地块后同步收缩；
// - 世界字段沿用 version 1 + chunkSize/chunks/bounds 结构，兼容既有快照/发布读取逻辑。
export const REFERENCE_SANDBOX_SCENE_TYPE = 'campus-reference'

export const REFERENCE_SANDBOX_ANCHOR_CHUNK = Object.freeze({ x: 0, z: 0 })
export const REFERENCE_SANDBOX_GRID_COLUMNS = 5
export const REFERENCE_SANDBOX_GRID_ROWS = 3
export const REFERENCE_SANDBOX_MAX_CHUNKS = 2500
export const REFERENCE_SANDBOX_MIN_CHUNK_COORD = -50
export const REFERENCE_SANDBOX_MAX_CHUNK_COORD = 50

function finiteNumber(value, fallback) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

export function referenceSandboxChunkKey(chunk) {
  return Number(chunk?.x) + ':' + Number(chunk?.z)
}

function chunksCoveringBounds(bounds, chunkWidth, chunkDepth) {
  const minChunkX = Math.floor((bounds.minX + chunkWidth / 2) / chunkWidth)
  const maxChunkX = Math.floor((bounds.maxX + chunkWidth / 2 - 1e-6) / chunkWidth)
  const minChunkZ = Math.floor((bounds.minZ + chunkDepth / 2) / chunkDepth)
  const maxChunkZ = Math.floor((bounds.maxZ + chunkDepth / 2 - 1e-6) / chunkDepth)
  const chunks = []
  for (let z = minChunkZ; z <= maxChunkZ; z += 1) {
    for (let x = minChunkX; x <= maxChunkX; x += 1) {
      chunks.push({ x, z })
    }
  }
  // 世界锚点 (0,0) 必须始终存在，保证协作默认地块与地块管理锚点稳定。
  if (!chunks.some(chunk => chunk.x === 0 && chunk.z === 0)) chunks.push({ ...REFERENCE_SANDBOX_ANCHOR_CHUNK })
  return chunks.slice(0, REFERENCE_SANDBOX_MAX_CHUNKS)
}

function createReferenceBaseGrid(contentBounds) {
  const bounds = contentBounds && typeof contentBounds === 'object' ? contentBounds : {}
  const rawWidth = finiteNumber(bounds.width, 1600)
  const rawDepth = finiteNumber(bounds.depth, 1010)
  const width = Math.max(20, Math.round(rawWidth > 0 ? rawWidth : 1600))
  const depth = Math.max(20, Math.round(rawDepth > 0 ? rawDepth : 1010))
  const chunkWidth = Math.max(20, Math.round(width / REFERENCE_SANDBOX_GRID_COLUMNS))
  const chunkDepth = Math.max(20, Math.round(depth / REFERENCE_SANDBOX_GRID_ROWS))
  const centerX = finiteNumber(bounds.centerX, 0)
  const centerZ = finiteNumber(bounds.centerZ, 0)
  const minX = finiteNumber(bounds.minX, centerX - width / 2)
  const maxX = finiteNumber(bounds.maxX, centerX + width / 2)
  const minZ = finiteNumber(bounds.minZ, centerZ - depth / 2)
  const maxZ = finiteNumber(bounds.maxZ, centerZ + depth / 2)
  const chunkBounds = { minX, maxX, minZ, maxZ }
  const chunkSize = { width: chunkWidth, depth: chunkDepth }
  return {
    chunkSize,
    bounds: chunkBounds,
    chunks: chunksCoveringBounds(chunkBounds, chunkWidth, chunkDepth),
  }
}

export function createReferenceSandboxWorldState(contentBounds) {
  const base = createReferenceBaseGrid(contentBounds)
  return buildReferenceWorldStateFromChunks(base, base.chunks)
}

export function isReferenceSandboxWorldState(state) {
  if (!state || typeof state !== 'object') return false
  if (state.version !== 1 || state.sceneType !== REFERENCE_SANDBOX_SCENE_TYPE) return false
  const width = finiteNumber(state.chunkSize?.width, 0)
  const depth = finiteNumber(state.chunkSize?.depth, 0)
  const chunks = Array.isArray(state.chunks) ? state.chunks : null
  if (!(width > 0) || !(depth > 0) || !chunks || !chunks.length || chunks.length > REFERENCE_SANDBOX_MAX_CHUNKS) return false
  const seen = new Set()
  for (const chunk of chunks) {
    const x = Number(chunk?.x)
    const z = Number(chunk?.z)
    if (!Number.isInteger(x) || !Number.isInteger(z)) return false
    if (Math.abs(x) > REFERENCE_SANDBOX_MAX_CHUNK_COORD || Math.abs(z) > REFERENCE_SANDBOX_MAX_CHUNK_COORD) return false
    const key = x + ':' + z
    if (seen.has(key)) return false
    seen.add(key)
  }
  return seen.has(REFERENCE_SANDBOX_ANCHOR_CHUNK.x + ':' + REFERENCE_SANDBOX_ANCHOR_CHUNK.z)
}

export function referenceSandboxChunkExtent(chunk, chunkSize) {
  const width = finiteNumber(chunkSize?.width, 0)
  const depth = finiteNumber(chunkSize?.depth, 0)
  const x = Number(chunk?.x)
  const z = Number(chunk?.z)
  if (!(width > 0) || !(depth > 0) || !Number.isInteger(x) || !Number.isInteger(z)) return null
  return {
    minX: x * width - width / 2,
    maxX: x * width + width / 2,
    minZ: z * depth - depth / 2,
    maxZ: z * depth + depth / 2,
  }
}

function buildReferenceWorldStateFromChunks(base, chunks) {
  const normalizedChunks = chunks.map(chunk => ({ x: Number(chunk.x), z: Number(chunk.z) }))
  const baseChunkKeys = new Set((base.chunks || []).map(referenceSandboxChunkKey))
  const baseBounds = base.bounds && [base.bounds.minX, base.bounds.maxX, base.bounds.minZ, base.bounds.maxZ].every(Number.isFinite)
    ? base.bounds
    : null
  // bounds 始终由现存地块的实际范围重算：回收初始或扩建地块后都会同步收缩。
  // 初始网格地块只计入它覆盖的原始内容范围（避免网格取整放大初始尺寸）；扩增地块按完整范围计入。
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const chunk of normalizedChunks) {
    let extent = referenceSandboxChunkExtent(chunk, base.chunkSize)
    if (!extent) continue
    if (baseBounds && baseChunkKeys.has(referenceSandboxChunkKey(chunk))) {
      extent = {
        minX: Math.max(extent.minX, baseBounds.minX),
        maxX: Math.min(extent.maxX, baseBounds.maxX),
        minZ: Math.max(extent.minZ, baseBounds.minZ),
        maxZ: Math.min(extent.maxZ, baseBounds.maxZ),
      }
      if (!(extent.maxX > extent.minX) || !(extent.maxZ > extent.minZ)) continue
    }
    minX = Math.min(minX, extent.minX)
    maxX = Math.max(maxX, extent.maxX)
    minZ = Math.min(minZ, extent.minZ)
    maxZ = Math.max(maxZ, extent.maxZ)
  }
  const bounds = Number.isFinite(minX) && Number.isFinite(maxX) && Number.isFinite(minZ) && Number.isFinite(maxZ)
    ? { minX, maxX, minZ, maxZ }
    : { ...(baseBounds || { minX: 0, maxX: 0, minZ: 0, maxZ: 0 }) }
  return {
    version: 1,
    sceneType: REFERENCE_SANDBOX_SCENE_TYPE,
    chunkSize: { width: base.chunkSize.width, depth: base.chunkSize.depth },
    chunks: normalizedChunks,
    bounds,
  }
}

/**
 * 校验并归一一份参考校园世界状态：
 * - 初始参考校园地块与扩建地块一样可被回收，不要求全部初始地块都存在；
 * - chunkSize 必须与当前参考校园一致（保证模型 chunk key 与协作锁稳定）；
 * - 所有地块必须是整数坐标、去重、|x|,|z| ≤ 50、总数 ≤ 2500，且必须包含锚点 (0,0)；
 * - bounds 按现存地块范围重算。校验失败返回 null。
 */
export function normalizeReferenceSandboxWorldState(state, contentBounds) {
  if (!isReferenceSandboxWorldState(state)) return null
  const base = createReferenceBaseGrid(contentBounds)
  if (Number(state.chunkSize?.width) !== base.chunkSize.width
    || Number(state.chunkSize?.depth) !== base.chunkSize.depth) return null
  const chunks = state.chunks.map(item => ({ x: Number(item.x), z: Number(item.z) }))
  const keys = new Set(chunks.map(referenceSandboxChunkKey))
  if (!keys.has(REFERENCE_SANDBOX_ANCHOR_CHUNK.x + ':' + REFERENCE_SANDBOX_ANCHOR_CHUNK.z)) return null
  return buildReferenceWorldStateFromChunks(base, chunks)
}

export function isValidReferenceSandboxWorldState(state, contentBounds) {
  return normalizeReferenceSandboxWorldState(state, contentBounds) !== null
}

export function canAddReferenceSandboxChunk(state, chunkX, chunkZ) {
  if (!isReferenceSandboxWorldState(state)) return false
  const x = Number(chunkX)
  const z = Number(chunkZ)
  if (!Number.isInteger(x) || !Number.isInteger(z)) return false
  if (Math.abs(x) > REFERENCE_SANDBOX_MAX_CHUNK_COORD || Math.abs(z) > REFERENCE_SANDBOX_MAX_CHUNK_COORD) return false
  if (!Array.isArray(state.chunks) || state.chunks.length >= REFERENCE_SANDBOX_MAX_CHUNKS) return false
  if (state.chunks.some(chunk => Number(chunk.x) === x && Number(chunk.z) === z)) return false
  return state.chunks.some(chunk => (
    (Number(chunk.x) === x - 1 && Number(chunk.z) === z)
    || (Number(chunk.x) === x + 1 && Number(chunk.z) === z)
    || (Number(chunk.x) === x && Number(chunk.z) === z - 1)
    || (Number(chunk.x) === x && Number(chunk.z) === z + 1)
  ))
}

export function addReferenceSandboxChunk(state, chunkX, chunkZ, contentBounds) {
  const normalized = normalizeReferenceSandboxWorldState(state, contentBounds)
  if (!normalized || !canAddReferenceSandboxChunk(normalized, chunkX, chunkZ)) return null
  const base = createReferenceBaseGrid(contentBounds)
  return buildReferenceWorldStateFromChunks(base, [
    ...normalized.chunks,
    { x: Number(chunkX), z: Number(chunkZ) },
  ])
}

export function removeReferenceSandboxChunk(state, chunkX, chunkZ, contentBounds) {
  const normalized = normalizeReferenceSandboxWorldState(state, contentBounds)
  if (!normalized) return null
  const x = Number(chunkX)
  const z = Number(chunkZ)
  if (!Number.isInteger(x) || !Number.isInteger(z)) return null
  if (x === REFERENCE_SANDBOX_ANCHOR_CHUNK.x && z === REFERENCE_SANDBOX_ANCHOR_CHUNK.z) return null
  if (!normalized.chunks.some(chunk => chunk.x === x && chunk.z === z)) return null
  const base = createReferenceBaseGrid(contentBounds)
  return buildReferenceWorldStateFromChunks(
    base,
    normalized.chunks.filter(chunk => !(chunk.x === x && chunk.z === z)),
  )
}

export function isReferenceCampusSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return false
  return snapshot.sceneType === REFERENCE_SANDBOX_SCENE_TYPE
    || snapshot.world?.sceneType === REFERENCE_SANDBOX_SCENE_TYPE
}

/** 返回世界坐标点所处的参考校园粗粒度地块（含已扩建地块）；落在现存地块之外时返回 null。 */
export function referenceSandboxChunkAtPoint(point, state) {
  if (!point || !isReferenceSandboxWorldState(state)) return null
  const x = finiteNumber(point.x, NaN)
  const z = finiteNumber(point.z, NaN)
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null
  const width = finiteNumber(state.chunkSize?.width, 0)
  const depth = finiteNumber(state.chunkSize?.depth, 0)
  const chunkX = Math.floor((x + width / 2) / width)
  const chunkZ = Math.floor((z + depth / 2) / depth)
  const exists = state.chunks.some(chunk => Number(chunk.x) === chunkX && Number(chunk.z) === chunkZ)
  return exists ? { x: chunkX, z: chunkZ } : null
}
