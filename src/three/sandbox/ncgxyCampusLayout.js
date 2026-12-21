/**
 * 示例校园布局（仓库内置最小占位数据，非真实校园布局）。
 *
 * 坐标约定与引擎一致：+x 向东、+z 向南、北为 -z；单位米。
 * 目标世界约 250×190（东/西、南/北各留安全余量），
 * 布局元素均落在 x∈[-125,125]、z∈[-100,100] 的安全范围内。
 * 真实校园布局数据已迁移到后端数据库参考校园 dataset payload。
 */
export const CAMPUS_WORLD_MIN_SIZE = Object.freeze({ width: 250, depth: 190 })

const HALF_PI = Math.PI / 2

export const NCGXY_CAMPUS_LAYOUT = Object.freeze([
  // ---- 示例地标 ----
  { category: 'campus', objectType: 'east-gate', name: '示例校门', x: 0, z: 92, ry: 0 },
  { category: 'campus', objectType: 'zhiyuan-building', name: '示例教学楼', x: -80, z: 62, ry: 0 },
  { category: 'campus', objectType: 'sports-field', name: '示例操场', x: 40, z: -32, ry: 0 },

  // ---- 示例道路 ----
  { category: 'road', objectType: 'asphalt-road', name: '示例主路', x: 0, z: 68, ry: HALF_PI, parameters: { length: 48 } },
  { category: 'road', objectType: 'asphalt-road', name: '示例主路', x: 0, z: 20, ry: HALF_PI, parameters: { length: 48 } },
  { category: 'road', objectType: 'concrete-road', name: '示例横路', x: -52, z: 42, ry: 0, parameters: { length: 100 } },
  { category: 'road', objectType: 'concrete-road', name: '示例横路', x: 52, z: 42, ry: 0, parameters: { length: 100 } },
  { category: 'road', objectType: 'brick-walkway', name: '示例步道', x: 0, z: 84, ry: 0, parameters: { length: 16 } },
  { category: 'road', objectType: 'stone-path', name: '示例石径', x: -80, z: 48, ry: HALF_PI, parameters: { length: 18 } },

  // ---- 示例绿化与设施 ----
  { category: 'vegetation', objectType: 'tree', name: '示例树木', x: -12, z: 74, ry: 0 },
  { category: 'vegetation', objectType: 'tree', name: '示例树木', x: 12, z: 74, ry: 0 },
  { category: 'facility', objectType: 'lamp', name: '示例路灯', x: -7, z: 50, ry: 0 },
  { category: 'facility', objectType: 'lamp', name: '示例路灯', x: 7, z: 50, ry: 0 },
  { category: 'facility', objectType: 'bench', name: '示例长椅', x: -10, z: 50, ry: 0 },
])

// 世界需要扩到的最小尺寸；已有更大世界时不缩不回。
// 返回四个方向各需扩多少块（expandWorld 以东/西加列、南/北加行的方式扩展）。
export function planCampusWorldExpansion(currentBounds) {
  const width = Math.max(0, Number(currentBounds?.maxX) - Number(currentBounds?.minX))
  const depth = Math.max(0, Number(currentBounds?.maxZ) - Number(currentBounds?.minZ))
  const chunkWidth = 54
  const chunkDepth = 42
  const extraColumns = Math.max(0, Math.ceil((CAMPUS_WORLD_MIN_SIZE.width - width) / chunkWidth))
  const extraRows = Math.max(0, Math.ceil((CAMPUS_WORLD_MIN_SIZE.depth - depth) / chunkDepth))
  return {
    east: Math.ceil(extraColumns / 2),
    west: Math.floor(extraColumns / 2),
    north: Math.ceil(extraRows / 2),
    south: Math.floor(extraRows / 2),
    width,
    depth,
  }
}
