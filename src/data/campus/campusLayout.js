/**
 * 示例校园底图（仓库内置最小占位数据）。
 *
 * 真实参考校园数据已迁移到后端数据库 campus_reference_dataset，由公开只读接口
 * GET /api/v1/campus-reference/v2 下发；公开仓库只保留这里的坐标换算函数与少量
 * 合成示例要素，保证任何人 clone 后仍可构建、运行测试并打开页面。
 */

export const CAMPUS_PLAN_REFERENCE = {
  image: {
    width: 1000,
    height: 500,
    source: '示例参考平面图（占位，非真实校园数据）',
    publishedAt: null,
    sourcePageUrl: null,
    sourceImageUrl: null,
  },
  mapBounds: {
    left: 153,
    top: 49,
    right: 844,
    bottom: 466,
  },
  // 仅为 Three.js 场景比例单位，不代表真实米制距离。
  worldWidth: 150,
  get worldDepth() {
    return this.worldWidth
      * (this.mapBounds.bottom - this.mapBounds.top)
      / (this.mapBounds.right - this.mapBounds.left)
  },
}

const bounds = CAMPUS_PLAN_REFERENCE.mapBounds
const scale = CAMPUS_PLAN_REFERENCE.worldWidth / (bounds.right - bounds.left)

/** 将道路/路径中心线转换为 Three.js 地面坐标点列。 */
export function mapPolylineToWorld(points) {
  if (!Array.isArray(points)) return []
  return points.map(([x, y]) => mapPixelToWorld(x, y))
}

/** 将道路中心线及宽度转换为统一世界空间数据，供 3D 渲染、碰撞和寻路复用。 */
export function mapRoadToWorld(road) {
  if (!road || !Array.isArray(road.points)) return null
  return {
    id: road.id,
    confidence: road.confidence,
    points: mapPolylineToWorld(road.points),
    width: (CAMPUS_ROAD_WIDTHS[road.id] || 12) * scale,
  }
}

/** 判断图像坐标点是否落在闭合环内（射线法）。 */
export function pointInCampusPolygon(point, ring) {
  if (!Array.isArray(ring) || ring.length < 3) return false
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j]
    const crosses = (yi > point[1]) !== (yj > point[1])
    if (crosses && point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

/** 判断点是否位于区域主体内；holes 表示主体内部的可通行洞区/岛屿。 */
export function pointInCampusArea(point, area) {
  if (area?.rect) {
    const [left, top, right, bottom] = area.rect
    return point[0] >= left && point[0] <= right && point[1] >= top && point[1] <= bottom
  }
  if (!area?.polygon || !pointInCampusPolygon(point, area.polygon)) return false
  return !(area.holes || []).some(hole => pointInCampusPolygon(point, hole))
}

/** 获取建筑 footprint 的图像坐标包围盒，兼容旧 rect 与新 polygon。 */
export function getCampusFootprintBounds(footprint) {
  if (Array.isArray(footprint?.rect) && footprint.rect.length === 4) return [...footprint.rect]
  if (!Array.isArray(footprint?.polygon) || footprint.polygon.length < 3) return null
  const xs = footprint.polygon.map(point => point[0])
  const ys = footprint.polygon.map(point => point[1])
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

/** 原图像素坐标 -> Three.js 地面坐标（X、Z）。 */
export function mapPixelToWorld(pixelX, pixelY) {
  return {
    x: (pixelX - (bounds.left + bounds.right) / 2) * scale,
    z: (pixelY - (bounds.top + bounds.bottom) / 2) * scale,
  }
}

/** 图像坐标多边形 -> Three.js 地面 X/Z 坐标点列。 */
export function mapPolygonToWorld(polygon) {
  return mapPolylineToWorld(polygon)
}

/** 像素矩形 -> 世界中心点、宽度和深度。 */
export function mapRectToWorld([left, top, right, bottom]) {
  const center = mapPixelToWorld((left + right) / 2, (top + bottom) / 2)
  return {
    ...center,
    width: (right - left) * scale,
    depth: (bottom - top) * scale,
  }
}

/**
 * 解析 FeatureCollection 对应的「像素 -> 世界」换算。
 *
 * 旧/示例校园底图沿用 CAMPUS_PLAN_REFERENCE.worldWidth / mapBounds 宽度（150 世界单位）；
 * 参考数据 v2 在 metadata.coordinateTransform 中声明自己的换算
 * （worldUnitsPerPixel = 1 / pxPerMeter，worldUnitsPerMeter = 1，即 1 世界单位 = 1 m）。
 * 渲染、碰撞、寻路、出生点与相机取景统一消费这一份换算，避免各端各自换算导致比例失配。
 */
export function resolveCampusWorldTransform(featureCollection) {
  const metadata = featureCollection?.metadata || {}
  const mapBounds = metadata.bounds || CAMPUS_PLAN_REFERENCE.mapBounds
  const coordinateTransform = metadata.coordinateTransform || {}
  const widthPx = mapBounds.right - mapBounds.left
  const depthPx = mapBounds.bottom - mapBounds.top
  const legacyUnitsPerPixel = CAMPUS_PLAN_REFERENCE.worldWidth
    / (CAMPUS_PLAN_REFERENCE.mapBounds.right - CAMPUS_PLAN_REFERENCE.mapBounds.left)
  const configuredUnitsPerPixel = Number(coordinateTransform.worldUnitsPerPixel)
  const hasConfiguredUnitsPerPixel = Number.isFinite(configuredUnitsPerPixel) && configuredUnitsPerPixel > 0
  const worldUnitsPerPixel = hasConfiguredUnitsPerPixel ? configuredUnitsPerPixel : legacyUnitsPerPixel
  const configuredUnitsPerMeter = Number(coordinateTransform.worldUnitsPerMeter)
  const worldUnitsPerMeter = Number.isFinite(configuredUnitsPerMeter) && configuredUnitsPerMeter > 0
    ? configuredUnitsPerMeter
    : null
  const isMetricReference = worldUnitsPerMeter !== null && Math.abs(worldUnitsPerMeter - 1) < 1e-6
  // 示例/旧校园保持 CAMPUS_PLAN_REFERENCE 的精确世界宽高（150 × 90.52），参考数据按声明的像素换算计算。
  const worldWidth = hasConfiguredUnitsPerPixel ? widthPx * worldUnitsPerPixel : CAMPUS_PLAN_REFERENCE.worldWidth
  const worldDepth = hasConfiguredUnitsPerPixel ? depthPx * worldUnitsPerPixel : CAMPUS_PLAN_REFERENCE.worldDepth
  const centerX = (mapBounds.left + mapBounds.right) / 2
  const centerY = (mapBounds.top + mapBounds.bottom) / 2
  const pixelToWorld = (pixelX, pixelY) => ({
    x: (Number(pixelX) - centerX) * worldUnitsPerPixel,
    z: (Number(pixelY) - centerY) * worldUnitsPerPixel,
  })
  const rectToWorld = ([left, top, right, bottom]) => {
    const center = pixelToWorld((left + right) / 2, (top + bottom) / 2)
    return {
      ...center,
      width: (right - left) * worldUnitsPerPixel,
      depth: (bottom - top) * worldUnitsPerPixel,
    }
  }
  return {
    mapBounds,
    worldUnitsPerPixel,
    worldUnitsPerMeter,
    isMetricReference,
    // 相对旧/示例校园 150 宽世界的线性放大倍数（旧世界 = 1），用于雾距、灯光等按比例扩展。
    worldScale: worldWidth / CAMPUS_PLAN_REFERENCE.worldWidth,
    worldWidth,
    worldDepth,
    pixelToWorld,
    rectToWorld,
    lengthToWorld: lengthPx => Number(lengthPx) * worldUnitsPerPixel,
  }
}

/** 示例出生点像素（合成占位坐标）。 */
export const CAMPUS_PLAYER_SPAWN_PIXEL = Object.freeze([420, 315])

/** 合成示例区域（非真实校园布局）。 */
export const CAMPUS_AREAS = [
  {
    id: 'example-water',
    name: '示例水景',
    type: 'water',
    confidence: 'low',
    holes: [[
      [195, 105], [225, 105], [220, 135], [198, 130],
    ]],
    polygon: [
      [170, 80], [260, 80], [250, 160], [180, 150],
    ],
  },
  {
    id: 'example-sports',
    name: '示例运动场',
    type: 'sports',
    confidence: 'low',
    rect: [600, 100, 700, 180],
  },
]

/** 合成示例道路中心线（非真实校园布局）。 */
export const CAMPUS_ROAD_CENTERLINES = [
  {
    id: 'example-main-road',
    name: '示例主路',
    confidence: 'low',
    points: [[200, 80], [400, 80], [650, 120]],
  },
  {
    id: 'example-branch-road',
    name: '示例支路',
    confidence: 'low',
    points: [[400, 80], [400, 250], [500, 400]],
  },
]

/** 道路图面宽度（像素）；统一作为 2D 绘制与 3D 地面宽度的唯一数据源。 */
export const CAMPUS_ROAD_WIDTHS = Object.freeze(Object.fromEntries(
  CAMPUS_ROAD_CENTERLINES.map(road => [road.id, 12]),
))

/** 合成示例建筑 footprint（非真实校园布局）。 */
export const CAMPUS_BUILDING_FOOTPRINTS = [
  { id: 'example-building-01', label: '示例建筑 01', rect: [260, 170, 340, 210], confidence: 'low' },
  { id: 'example-building-02', label: '示例建筑 02', rect: [380, 260, 460, 300], confidence: 'low' },
]

/** 判断圆形角色碰撞体是否与校园多边形相交，避免只采样中心点时擦边穿墙。 */
export function circleIntersectsCampusPolygon(center, radius, ring) {
  if (!Array.isArray(center) || center.length < 2 ||
    !center.every(Number.isFinite) || !Number.isFinite(radius) || radius < 0 ||
    !Array.isArray(ring) || ring.length < 3) return false
  if (pointInCampusPolygon(center, ring)) return true

  const [cx, cy] = center
  const radiusSquared = radius * radius
  for (let index = 0; index < ring.length; index++) {
    const [ax, ay] = ring[index]
    const [bx, by] = ring[(index + 1) % ring.length]
    const dx = bx - ax
    const dy = by - ay
    const lengthSquared = dx * dx + dy * dy
    const projection = lengthSquared > 0
      ? Math.max(0, Math.min(1, ((cx - ax) * dx + (cy - ay) * dy) / lengthSquared))
      : 0
    const nearestX = ax + projection * dx
    const nearestY = ay + projection * dy
    const distanceX = cx - nearestX
    const distanceY = cy - nearestY
    if (distanceX * distanceX + distanceY * distanceY <= radiusSquared) return true
  }
  return false
}
