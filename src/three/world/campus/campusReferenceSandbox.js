// 参考校园 v2（1 世界单位 = 1 m）作为沙盒底景时的固定世界描述。
// 参考校园约 1600×1010 m，不能沿用 54×42 的空白沙盒单块地面，也不能按 54 m 细分出数百上千块；
// 这里按「5 列 × 3 行」粗粒度地块网格覆盖校园内容包络（约 320×337 m/块，共 15 块）：
// - 供沙盒「世界空间 / 地块管理」面板显示真实世界尺寸与粗粒度地块；
// - 供协作快照与地块编辑锁按 15 个区域分组模型（模型 key 由 chunkSize 计算）；
// - 参考校园底景固定，所有地块受保护，不支持回收或扩建；
// - 世界字段沿用 version 1 + chunkSize/chunks/bounds 结构，兼容既有快照/发布读取逻辑。
export const REFERENCE_SANDBOX_SCENE_TYPE = 'campus-reference'

export const REFERENCE_SANDBOX_ANCHOR_CHUNK = Object.freeze({ x: 0, z: 0 })
export const REFERENCE_SANDBOX_GRID_COLUMNS = 5
export const REFERENCE_SANDBOX_GRID_ROWS = 3
export const REFERENCE_SANDBOX_MAX_CHUNKS = 2500

function finiteNumber(value, fallback) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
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

export function createReferenceSandboxWorldState(contentBounds) {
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
  return {
    version: 1,
    sceneType: REFERENCE_SANDBOX_SCENE_TYPE,
    chunkSize: { width: chunkWidth, depth: chunkDepth },
    chunks: chunksCoveringBounds(chunkBounds, chunkWidth, chunkDepth),
    bounds: { minX, maxX, minZ, maxZ },
  }
}

export function isReferenceSandboxWorldState(state) {
  if (!state || typeof state !== 'object') return false
  if (state.version !== 1 || state.sceneType !== REFERENCE_SANDBOX_SCENE_TYPE) return false
  const width = finiteNumber(state.chunkSize?.width, 0)
  const depth = finiteNumber(state.chunkSize?.depth, 0)
  const chunks = Array.isArray(state.chunks) ? state.chunks : null
  if (!(width > 0) || !(depth > 0) || !chunks || !chunks.length || chunks.length > REFERENCE_SANDBOX_MAX_CHUNKS) return false
  if (!chunks.every(chunk => Number.isInteger(Number(chunk?.x)) && Number.isInteger(Number(chunk?.z)))) return false
  return chunks.some(chunk => Number(chunk?.x) === 0 && Number(chunk?.z) === 0)
}

export function isReferenceCampusSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return false
  return snapshot.sceneType === REFERENCE_SANDBOX_SCENE_TYPE
    || snapshot.world?.sceneType === REFERENCE_SANDBOX_SCENE_TYPE
}

/** 返回世界坐标点所处的参考校园粗粒度地块；落在 15 块网格之外时返回 null。 */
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
