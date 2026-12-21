import { CAMPUS_PLAN_REFERENCE } from '../campusLayout.js'

/**
 * 校园 Demo v2（registered-campus-v2）→ WorldWeave 主项目 FeatureCollection 转换器。
 *
 * Demo 数据是 campus-local 米制（x=东、y=南）。主项目 createCampusScene 的既有渲染/碰撞
 * 链路（mapPixelToWorld、campusGeoJSON 校验、编辑器）统一以 1000×500 参考图像素系
 * （REFERENCE_CAMPUS_IMAGE_PIXEL，mapBounds 153/49/844/466）为坐标基础。
 *
 * 为避免在渲染端引入第二套坐标系，这里对所有要素使用同一个二维线性变换：
 *   - 取全部待转换几何的 campus-local 米制包络；
 *   - 等比缩放（x/y 同一比例，不旋转、不分层平移）后居中放入 CAMPUS_PLAN_REFERENCE.mapBounds；
 *   - 像素 -> 世界换算按「1 世界单位 = 1 m」声明：worldUnitsPerPixel = 1 / pxPerMeter，
 *     即 1600 m 宽校园在 Three.js 世界中约 1600 世界单位宽（与角色 1 单位 = 1 m 一致）。
 *   - 高度 = height_m 直接使用（verticalDisplayScale = 1.0），不做垂直夸张；
 *     道路宽度 = width_m，树冠/树高按 crownRadiusM / heightM 的真实米制尺寸。
 * 该变换只做等比缩放与平移，不改变任何要素之间的相对位置、朝向与比例。
 *
 * 所有输入数据均为参考数据（非测绘成果），转换后逐要素保留原始 confidence / pending_confirmation
 * 等字段，并附加 referenceData: true、surveyed: false 标注。
 */

export const REFERENCE_CAMPUS_V2_DATASET_ID = 'reference-campus-v2'
export const REFERENCE_CAMPUS_V2_ACCURACY_NOTE =
  '参考数据（非测绘成果）：由校园 Demo registered-campus-v2 的第三方影像/开放数据/手绘图逐栋目视对账结果转换而来，' +
  '不得用于权属、导航、消防或工程安全用途；高度/层数仍为 estimated_placeholder 展示占位。'

const REFERENCE_SOURCE_DATASET = 'registered-campus-v2'
const SOURCE_DATASET_VERSION = '2026-12-20-v2'

// 参考校园按「1 世界单位 = 1 m」呈现（角色 2.1 世界单位 ≈ 2.1 m，建筑 40 m 宽 = 40 单位）。
// 建筑高度直接使用 height_m（展示系数 1.0），不再为旧像素体量做垂直夸张；
// 原始 height_m 原样保留在要素属性中，便于核对。
export const REFERENCE_HEIGHT_DISPLAY_SCALE = 1

// 主项目 createPixelBuilding 既有像素风建筑模板与墙面色板（按原 kind 配色，原始 color 仍保留在 properties.color）。
const BUILDING_STYLES_BY_KIND = Object.freeze({
  admin: { template: '办公楼', wall: 'wallCream' },
  academic: { template: '教学楼', wall: 'wallCream' },
  library: { template: '图书馆', wall: 'wallCream' },
  dorm: { template: '宿舍楼', wall: 'wallMint' },
  dining: { template: '街区楼 B', wall: 'wallPeach' },
  culture: { template: '庭院楼', wall: 'wallCream' },
  sports: { template: '体育馆', wall: 'wallPeach' },
  service: { template: '办公楼', wall: 'wallCream' },
  building: { template: '街区楼 B', wall: 'wallCream' },
  gate: { template: '街区楼 B', wall: 'wallPeach' },
})

const TREE_TYPES = Object.freeze({
  e: '常绿树',
  b: '阔叶树',
  f: '花树',
})

const ALLOWED_CONFIDENCE = new Set(['low', 'medium', 'high'])

function round(value, digits = 4) {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

/**
 * Demo map-context 使用 medium-high / low-medium 等细分置信度；
 * 主项目契约仅接受 low / medium / high，这里保守归一化并保留原值到 sourceConfidence。
 */
export function normalizeReferenceConfidence(value) {
  const raw = String(value ?? '').trim().toLowerCase()
  if (ALLOWED_CONFIDENCE.has(raw)) return raw
  if (raw === 'medium-high' || raw === 'medium_high') return 'medium'
  if (raw === 'low-medium' || raw === 'low_medium') return 'low'
  return 'low'
}

function forEachCoordinate(value, visit) {
  if (!Array.isArray(value)) return
  if (value.length >= 2 && Number.isFinite(Number(value[0])) && Number.isFinite(Number(value[1]))) {
    visit(Number(value[0]), Number(value[1]))
    return
  }
  value.forEach(child => forEachCoordinate(child, visit))
}

/** 计算所有待转换 campus-local 米制几何的联合包络。 */
export function computeReferenceV2MetricBounds({ buildingsGeoJSON, mapContext }) {
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  const include = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
    minY = Math.min(minY, y)
    maxY = Math.max(maxY, y)
  }
  for (const feature of buildingsGeoJSON?.features || []) {
    for (const ring of feature?.geometry?.coordinates || []) forEachCoordinate(ring, include)
  }
  for (const key of ['ground', 'water', 'greens', 'roads', 'bridges']) {
    for (const item of mapContext?.[key] || []) forEachCoordinate(item?.local, include)
  }
  for (const tree of mapContext?.trees?.items || []) {
    include(Number(tree?.[0]), Number(tree?.[1]))
  }
  for (const item of mapContext?.landmarkOverlays || []) {
    if (Array.isArray(item?.local) && item.local.length === 2 && Number.isFinite(Number(item.local[0]))) {
      include(Number(item.local[0]), Number(item.local[1]))
    }
  }
  if (![minX, maxX, minY, maxY].every(Number.isFinite)) {
    throw new Error('参考数据缺少有效的 campus-local 米制坐标，无法建立坐标变换')
  }
  return { minX, maxX, minY, maxY, width: maxX - minX, depth: maxY - minY }
}

/**
 * 建立 campus-local 米制 → 主项目参考图像素系的等比线性变换。
 * 返回的 meterToPixel / heightMetersToWorld 以及变换元数据会被写进 FeatureCollection.metadata。
 */
export function createReferenceV2Transform({ buildingsGeoJSON, mapContext }) {
  const sourceBoundsM = computeReferenceV2MetricBounds({ buildingsGeoJSON, mapContext })
  const mapBounds = CAMPUS_PLAN_REFERENCE.mapBounds
  const targetWidth = mapBounds.right - mapBounds.left
  const targetHeight = mapBounds.bottom - mapBounds.top
  // 等比缩放：取宽高两个方向中更紧的比例，保证所有要素都在 mapBounds 内且 x/y 比例一致。
  const pxPerMeter = Math.min(targetWidth / sourceBoundsM.width, targetHeight / sourceBoundsM.depth)
  const mappedWidth = sourceBoundsM.width * pxPerMeter
  const mappedDepth = sourceBoundsM.depth * pxPerMeter
  const offsetX = mapBounds.left + (targetWidth - mappedWidth) / 2
  const offsetY = mapBounds.top + (targetHeight - mappedDepth) / 2
  // 参考场景按真实米制呈现：worldUnitsPerPixel = 1 / pxPerMeter，使像素换算回世界后 1 m = 1 世界单位。
  // 与旧校园（mapBounds 691 px = 150 世界单位）不同，该换算由 dataset metadata 驱动。
  const worldUnitsPerPixel = 1 / pxPerMeter
  const worldUnitsPerMeter = pxPerMeter * worldUnitsPerPixel

  const meterToPixel = ([x, y]) => [
    round(offsetX + (Number(x) - sourceBoundsM.minX) * pxPerMeter),
    round(offsetY + (Number(y) - sourceBoundsM.minY) * pxPerMeter),
  ]

  return {
    sourceBoundsM,
    pxPerMeter,
    worldUnitsPerPixel,
    worldUnitsPerMeter,
    offsetPx: { x: round(offsetX), y: round(offsetY) },
    originMetricM: { x: sourceBoundsM.minX, y: sourceBoundsM.minY },
    meterToPixel,
    metersToWorld: meters => Number(meters) * worldUnitsPerMeter,
  }
}

function closeRingFromPoints(points) {
  const cleaned = []
  for (const point of points) {
    const previous = cleaned[cleaned.length - 1]
    if (previous && previous[0] === point[0] && previous[1] === point[1]) continue
    cleaned.push(point)
  }
  if (cleaned.length > 1 && cleaned[0][0] === cleaned[cleaned.length - 1][0] && cleaned[0][1] === cleaned[cleaned.length - 1][1]) {
    cleaned.pop()
  }
  if (cleaned.length < 3) return cleaned
  return [...cleaned, [...cleaned[0]]]
}

function convertRing(ring, transform) {
  if (!Array.isArray(ring)) return []
  return closeRingFromPoints(ring
    .filter(point => Array.isArray(point) && point.length >= 2 && Number.isFinite(Number(point[0])) && Number.isFinite(Number(point[1])))
    .map(point => transform.meterToPixel(point)))
}

function convertLine(points, transform) {
  if (!Array.isArray(points)) return []
  return points
    .filter(point => Array.isArray(point) && point.length >= 2 && Number.isFinite(Number(point[0])) && Number.isFinite(Number(point[1])))
    .map(point => transform.meterToPixel(point))
}

function convertPoint(point, transform) {
  if (!Array.isArray(point) || point.length < 2) return [0, 0]
  return transform.meterToPixel(point)
}

function referenceReferenceFields(rawSource) {
  return {
    sourceDataset: REFERENCE_SOURCE_DATASET,
    sourceDatasetVersion: SOURCE_DATASET_VERSION,
    datasetId: REFERENCE_CAMPUS_V2_DATASET_ID,
    referenceData: true,
    surveyed: false,
    verificationStatus: 'unverified',
    qualityStatus: 'unverified',
    source: rawSource || REFERENCE_SOURCE_DATASET,
  }
}

function convertBuildingFeature(feature, transform) {
  const raw = feature.properties || {}
  const kind = raw.kind || 'building'
  const isGate = kind === 'gate'
  const isSportsField = kind === 'sports-field'
  const isPlaza = kind === 'plaza'
  const featureType = isSportsField ? 'sports' : isPlaza ? 'plaza' : 'building'
  const style = BUILDING_STYLES_BY_KIND[kind] || BUILDING_STYLES_BY_KIND.building
  const heightM = Number(raw.height_m)
  const heightWorld = Number.isFinite(heightM)
    ? round(Math.max(0, heightM) * transform.worldUnitsPerMeter * REFERENCE_HEIGHT_DISPLAY_SCALE)
    : undefined
  const ring = feature.geometry?.coordinates?.[0] || []
  const base = referenceReferenceFields(raw.source)
  const properties = {
    ...raw,
    id: feature.id,
    name: raw.name || feature.id,
    featureType,
    category: isGate ? 'campus-gate' : isSportsField ? 'sports' : isPlaza ? 'plaza' : kind,
    originalKind: kind,
    confidence: normalizeReferenceConfidence(raw.confidence),
    sourceConfidence: raw.confidence ?? null,
    ...base,
    walkable: featureType === 'building' ? false : true,
  }
  if (featureType === 'building') {
    Object.assign(properties, {
      template: style.template,
      wall: style.wall,
      // 参考数据 89 个挤出体块共用主项目像素建筑生成器；降低立面窗格密度以控制逐个 Mesh 的 draw call。
      windowDensity: 0.35,
      height: heightWorld,
      height_m: Number.isFinite(heightM) ? heightM : null,
      height_status: raw.height_status || 'estimated_placeholder',
      estimatedHeight: true,
      isGateStructure: isGate,
    })
  } else {
    // 平面场地保留原始 height_m(=0)/surface/color 等字段，不输出挤出高度。
    Object.assign(properties, {
      areaType: kind,
      heightWorld: 0,
    })
  }
  return {
    type: 'Feature',
    id: feature.id,
    properties,
    geometry: {
      type: 'Polygon',
      coordinates: [convertRing(ring, transform)],
    },
  }
}

function convertGroundFeature(ground, transform) {
  const raw = ground || { id: 'campus-ground', name: '校园用地', kind: 'ground', local: [] }
  const { local, ...rest } = raw
  const base = referenceReferenceFields('map-context-2026-v2/ground')
  return {
    type: 'Feature',
    id: raw.id || 'campus-ground',
    properties: {
      ...rest,
      id: raw.id || 'campus-ground',
      name: raw.name || '校园用地',
      featureType: 'boundary',
      category: 'campus-ground',
      originalKind: raw.kind || 'ground',
      confidence: normalizeReferenceConfidence(raw.confidence ?? 'medium'),
      sourceConfidence: raw.confidence ?? null,
      ...base,
      source: raw.source || 'map-context-2026-v2/ground',
      walkable: true,
    },
    geometry: { type: 'Polygon', coordinates: [convertRing(local, transform)] },
  }
}

function convertWaterFeature(item, transform) {
  const { local, shore, bays, ...rest } = item
  const base = referenceReferenceFields(item.source || 'map-context-2026-v2/water')
  return {
    type: 'Feature',
    id: item.id,
    properties: {
      ...rest,
      id: item.id,
      name: item.name || item.id,
      featureType: 'water',
      category: 'water',
      originalKind: item.kind || 'water',
      confidence: normalizeReferenceConfidence(item.confidence),
      sourceConfidence: item.confidence ?? null,
      ...base,
      centroidLocalM: Array.isArray(item.centroid_local) ? [...item.centroid_local] : null,
      baysCount: Array.isArray(bays) ? bays.length : 0,
      hasShoreRing: Array.isArray(shore) && shore.length >= 3,
      walkable: false,
    },
    geometry: { type: 'Polygon', coordinates: [convertRing(local, transform)] },
  }
}

function convertGreenFeature(item, transform) {
  const { local, ...rest } = item
  const base = referenceReferenceFields(item.source || 'map-context-2026-v2/greens')
  return {
    type: 'Feature',
    id: item.id,
    properties: {
      ...rest,
      id: item.id,
      name: item.name || item.id,
      featureType: 'green',
      category: item.kind || 'vegetation',
      originalKind: item.kind || 'green',
      confidence: normalizeReferenceConfidence(item.confidence),
      sourceConfidence: item.confidence ?? null,
      ...base,
      centroidLocalM: Array.isArray(item.centroid_local) ? [...item.centroid_local] : null,
      walkable: true,
    },
    geometry: { type: 'Polygon', coordinates: [convertRing(local, transform)] },
  }
}

function convertRoadFeature(road, transform, { bridge = false } = {}) {
  const { local, ...rest } = road
  const widthM = Number(road.width_m)
  const safeWidthM = Number.isFinite(widthM) && widthM > 0 ? widthM : bridge ? 5 : 6
  // 主项目 road.width 以参考图像素为单位：渲染端再用 worldWidth/(mapBounds 宽) 换算成世界宽度。
  const widthPx = round(Math.max(0.5, safeWidthM * transform.pxPerMeter))
  const base = referenceReferenceFields(road.source || (bridge ? 'map-context-2026-v2/bridges' : 'map-context-2026-v2/roads'))
  return {
    type: 'Feature',
    id: road.id,
    properties: {
      ...rest,
      id: road.id,
      name: road.name || road.id,
      featureType: 'road',
      category: bridge ? 'bridge' : (road.kind || 'road'),
      originalKind: road.kind || (bridge ? 'bridge' : 'road'),
      confidence: normalizeReferenceConfidence(road.confidence),
      sourceConfidence: road.confidence ?? null,
      ...base,
      width: widthPx,
      width_m: safeWidthM,
      isBridge: Boolean(bridge),
      bridgeStructure: bridge ? (road.kind || 'bridge') : null,
      walkable: true,
    },
    geometry: { type: 'LineString', coordinates: convertLine(local, transform) },
  }
}

function convertTreeFeature(item, index, transform, groupsById) {
  const [x, y, crownRadiusM, heightM, typeCode, groupId] = item
  const id = 'tree-' + String(index + 1).padStart(4, '0')
  const typeName = TREE_TYPES[typeCode] || '树木'
  const groupName = groupsById.get(groupId) || groupId || '未分组'
  const crown = Number(crownRadiusM) > 0 ? Number(crownRadiusM) : 3
  // addPixelTree 的基础树冠最大宽度约 1.8；按真实冠幅（2*crownRadiusM 米）换算视觉缩放系数。
  // 参考场景渲染端同时读取 crownRadiusM / heightM 生成真实米制尺寸的树冠与树干。
  const scale = round(Math.max(0.05, (2 * crown * transform.worldUnitsPerMeter) / 1.8), 3)
  const base = referenceReferenceFields('esri-world-imagery-z19-tree-mask')
  return {
    type: 'Feature',
    id,
    properties: {
      id,
      name: typeName,
      featureType: 'object',
      objectType: 'tree',
      category: 'tree',
      treeType: typeCode || null,
      treeTypeName: typeName,
      crownRadiusM: round(crown, 2),
      heightM: Number(heightM) || null,
      treeGroup: groupId || null,
      treeGroupName: groupName,
      scale,
      rotation: 0,
      confidence: 'medium',
      sourceConfidence: null,
      ...base,
      walkable: false,
    },
    geometry: { type: 'Point', coordinates: convertPoint([x, y], transform) },
  }
}

function convertLandmarkOverlay(item, transform) {
  const base = referenceReferenceFields('map-context-2026-v2/landmarkOverlays')
  return {
    type: 'Feature',
    id: item.id,
    properties: {
      id: item.id,
      name: item.name || item.id,
      featureType: 'poi',
      category: item.kind || 'landmark',
      originalKind: item.kind || null,
      description: item.description || '',
      confidence: 'low',
      sourceConfidence: null,
      ...base,
      walkable: true,
    },
    geometry: { type: 'Point', coordinates: convertPoint(item.local, transform) },
  }
}

/**
 * 将 demo v2 建筑 GeoJSON + 景观上下文 JSON 转为 WorldWeave 主项目 FeatureCollection。
 */
export function convertReferenceCampusV2({ buildingsGeoJSON, mapContext, transform, datasetName, spawnFeatureId } = {}) {
  if (!buildingsGeoJSON || buildingsGeoJSON.type !== 'FeatureCollection' || !Array.isArray(buildingsGeoJSON.features)) {
    throw new Error('参考数据缺少有效的建筑 FeatureCollection')
  }
  if (!mapContext || typeof mapContext !== 'object') {
    throw new Error('参考数据缺少 map-context 景观上下文')
  }
  const resolvedTransform = transform || createReferenceV2Transform({ buildingsGeoJSON, mapContext })
  const { meterToPixel, worldUnitsPerMeter, worldUnitsPerPixel, pxPerMeter } = resolvedTransform

  const features = []
  const buildingsLayers = buildingsGeoJSON.features.map(feature => convertBuildingFeature(feature, resolvedTransform))
  features.push(...buildingsLayers)
  features.push(convertGroundFeature(mapContext.ground?.[0], resolvedTransform))

  const waterFeatures = (mapContext.water || []).map(item => convertWaterFeature(item, resolvedTransform))
  const greenFeatures = (mapContext.greens || []).map(item => convertGreenFeature(item, resolvedTransform))
  const roadFeatures = (mapContext.roads || []).map(item => convertRoadFeature(item, resolvedTransform))
  const bridgeFeatures = (mapContext.bridges || []).map(item => convertRoadFeature(item, resolvedTransform, { bridge: true }))
  features.push(...waterFeatures, ...greenFeatures, ...roadFeatures, ...bridgeFeatures)

  const treeGroups = new Map((mapContext.trees?.groups || []).map(group => [group.id, group.name]))
  const treeFeatures = (mapContext.trees?.items || []).map((item, index) => convertTreeFeature(item, index, resolvedTransform, treeGroups))
  features.push(...treeFeatures)

  const landmarkFeatures = (mapContext.landmarkOverlays || []).map(item => convertLandmarkOverlay(item, resolvedTransform))
  features.push(...landmarkFeatures)

  // 去重保护：源数据 ID 应唯一，若出现冲突直接报错，避免静默覆盖。
  const seenIds = new Set()
  for (const feature of features) {
    if (seenIds.has(feature.id)) throw new Error(`参考数据转换出现重复 Feature ID：${feature.id}`)
    seenIds.add(feature.id)
  }

  // 跟随视角默认出生点：取广场中心（开阔铺装场地），避免沿用旧校园固定像素点
  // 落在参考数据建筑间隙中被第三人称镜头遮挡。可通过 spawnFeatureId 指定具体广场要素。
  const spawnPlaza = (spawnFeatureId
    ? buildingsGeoJSON.features.find(feature => feature.id === spawnFeatureId)
    : null)
    || buildingsGeoJSON.features.find(feature => feature.properties?.kind === 'plaza' && Array.isArray(feature.properties?.centroid_local_m))
    || buildingsGeoJSON.features.find(feature => feature.properties?.kind === 'plaza')
  const spawnFallbackMetricM = [
    round((resolvedTransform.sourceBoundsM.minX + resolvedTransform.sourceBoundsM.maxX) / 2, 3),
    round((resolvedTransform.sourceBoundsM.minY + resolvedTransform.sourceBoundsM.maxY) / 2, 3),
  ]
  const spawnMetricM = Array.isArray(spawnPlaza?.properties?.centroid_local_m)
    ? spawnPlaza.properties.centroid_local_m
    : (Array.isArray(spawnPlaza?.geometry?.coordinates?.[0]?.[0])
      ? spawnPlaza.geometry.coordinates[0][0]
      : spawnFallbackMetricM)
  const spawnPixel = meterToPixel(spawnMetricM)

  const mapBounds = CAMPUS_PLAN_REFERENCE.mapBounds
  const mapWidthPx = mapBounds.right - mapBounds.left
  const mapDepthPx = mapBounds.bottom - mapBounds.top
  const mapCenterPx = { x: (mapBounds.left + mapBounds.right) / 2, y: (mapBounds.top + mapBounds.bottom) / 2 }
  const spawnWorld = {
    x: round((spawnPixel[0] - mapCenterPx.x) * worldUnitsPerPixel, 3),
    z: round((spawnPixel[1] - mapCenterPx.y) * worldUnitsPerPixel, 3),
  }

  const countBy = predicate => features.filter(predicate).length
  const counts = {
    sourceBuildingFeatures: buildingsGeoJSON.features.length,
    buildings: countBy(feature => feature.properties.featureType === 'building' && feature.properties.isGateStructure !== true),
    gatesAsBuildingBlocks: countBy(feature => feature.properties.featureType === 'building' && feature.properties.isGateStructure === true),
    buildingLayerFeatures: countBy(feature => feature.properties.featureType === 'building'),
    sportsFields: countBy(feature => feature.properties.featureType === 'sports'),
    plazas: countBy(feature => feature.properties.featureType === 'plaza'),
    roads: countBy(feature => feature.properties.featureType === 'road' && feature.properties.isBridge !== true),
    bridges: countBy(feature => feature.properties.featureType === 'road' && feature.properties.isBridge === true),
    roadLayerFeatures: countBy(feature => feature.properties.featureType === 'road'),
    waterBodies: countBy(feature => feature.properties.featureType === 'water'),
    greens: countBy(feature => feature.properties.featureType === 'green'),
    trees: countBy(feature => feature.properties.featureType === 'object' && feature.properties.objectType === 'tree'),
    landmarkOverlays: countBy(feature => feature.properties.featureType === 'poi'),
    boundary: countBy(feature => feature.properties.featureType === 'boundary'),
    totalFeatures: features.length,
    pendingConfirmation: countBy(feature => feature.properties.pending_confirmation === true),
  }

  const metadata = {
    id: REFERENCE_CAMPUS_V2_DATASET_ID,
    name: datasetName || mapContext.datasetName || '参考校园数据 v2（registered-campus-v2）',
    version: '2.0.0',
    coordinateSystem: 'REFERENCE_CAMPUS_IMAGE_PIXEL',
    coordinateUnit: 'pixel',
    width: CAMPUS_PLAN_REFERENCE.image.width,
    height: CAMPUS_PLAN_REFERENCE.image.height,
    bounds: { ...mapBounds },
    // 参考场景世界换算：1 世界单位 = 1 m（Three.js 场景、碰撞、寻路、相机统一读取这份声明）。
    worldUnitsPerPixel: round(worldUnitsPerPixel, 10),
    worldUnitsPerMeter: round(worldUnitsPerMeter, 10),
    worldSize: {
      width: round(mapWidthPx * worldUnitsPerPixel, 3),
      depth: round(mapDepthPx * worldUnitsPerPixel, 3),
    },
    source: 'registered-campus-v2 (named-building-footprints-2026-v2 + map-context-2026-v2)',
    sourceDataset: REFERENCE_SOURCE_DATASET,
    sourceDatasetVersion: SOURCE_DATASET_VERSION,
    sourceCreatedAt: buildingsGeoJSON.createdAt || null,
    mapContextInventoryVersion: mapContext.inventoryVersion || null,
    isReferenceData: true,
    surveyed: false,
    referenceOnly: true,
    accuracyNote: REFERENCE_CAMPUS_V2_ACCURACY_NOTE,
    sourceCoordinateSystem: {
      name: 'campus-local-metric',
      unit: 'metre',
      x: 'east',
      y: 'south',
      originWgs84: mapContext.coordinateSystem?.originWgs84 || null,
      note: mapContext.coordinateSystem?.note || '',
      crsNote: buildingsGeoJSON.crsNote || '',
    },
    coordinateTransform: {
      method: 'uniform-scale-linear-fit-into-map-bounds',
      description: 'campus-local 米制按统一比例等比缩放并居中映射到 CAMPUS_PLAN_REFERENCE.mapBounds；x=东→+pixelX，y=南→+pixelY；无旋转、无分层平移。像素→世界使用 worldUnitsPerPixel = 1 / scalePxPerMeter（worldUnitsPerMeter = 1，1 世界单位 = 1 m）；建筑高度 = height_m（垂直展示系数 1.0）；道路宽度 = width_m；树冠/树高按 crownRadiusM / heightM 的真实米制尺寸渲染。',
      sourceBoundsM: resolvedTransform.sourceBoundsM,
      targetBoundsPx: { ...mapBounds },
      scalePxPerMeter: round(pxPerMeter, 8),
      offsetPx: resolvedTransform.offsetPx,
      originMetricM: resolvedTransform.originMetricM,
      worldUnitsPerPixel: round(worldUnitsPerPixel, 10),
      worldUnitsPerMeter: round(worldUnitsPerMeter, 10),
      verticalDisplayScale: REFERENCE_HEIGHT_DISPLAY_SCALE,
      worldSize: {
        width: round(mapWidthPx * worldUnitsPerPixel, 3),
        depth: round(mapDepthPx * worldUnitsPerPixel, 3),
      },
      formula: 'pixel = offsetPx + (metric - originMetricM) * scalePxPerMeter; world = (pixel - mapCenterPx) * worldUnitsPerPixel; worldUnitsPerPixel = 1 / scalePxPerMeter (1 世界单位 = 1 m); heightWorld = height_m * worldUnitsPerMeter * verticalDisplayScale(1.0); road.width = width_m * scalePxPerMeter',
    },
    counts,
    // 主项目 createCampusScene 读取该像素点作为角色初始位置（参考数据广场中心）。
    spawnPixel,
    spawnMetricM: [...spawnMetricM],
    spawnWorld,
    spawnNote: '角色初始位置为参考数据广场地标中心（非测绘定位）；spawnPixel 为参考图像素系，spawnMetricM 为 campus-local 米制，spawnWorld 为按「1 世界单位 = 1 m」换算后的 Three.js 世界坐标。',
    sources: [
      ...(mapContext.sources || []),
      {
        id: 'registered-campus-v2-buildings',
        title: 'named-building-footprints-2026-v2.geojson',
        role: `${counts.buildings} 栋建筑 + ${counts.gatesAsBuildingBlocks} 个校门门楼 + ${counts.plazas + counts.sportsFields} 个平面场地（${counts.plazas} 广场 + ${counts.sportsFields} 运动场）`,
      },
    ],
    methodNotes: {
      buildingKinds: 'admin/service/academic/dorm/building/dining/culture/sports/library → featureType=building（挤出体块，高度 = height_m × worldUnitsPerMeter(1) × verticalDisplayScale(1.0)，即高度直接等于真实米数，height_m 原值保留）',
      gateKinds: 'kind=gate（门楼 footprint Polygon）在主项目无对应面渲染契约（主项目 gate 为 Point 且渲染器不绘制），转为主项目 building 层的低矮体块并保留 originalKind=gate、category=campus-gate、isGateStructure=true',
      flatSites: 'kind=sports-field → featureType=sports；kind=plaza → featureType=plaza',
      context: 'water → water；greens → green；roads → road（width = width_m × scalePxPerMeter，渲染世界宽度 = width_m）；bridges → road（category=bridge, isBridge=true）；trees → object/objectType=tree（保留 crownRadiusM / heightM，渲染端按真实米制尺寸生成树冠/树干）；landmarkOverlays → poi（不渲染，仅目录/点位参考）；ground → boundary',
      confidence: '主项目只接受 low/medium/high；medium-high → medium，low-medium → low，原始值保留在 sourceConfidence',
      verificationStatus: '全部为 unverified（参考数据，未经现场核验）；原始 review_status / pending_confirmation 保留在对应要素',
      renderHints: `建筑按 kind 选择主项目模板/墙面色板并设置 windowDensity=0.35 控制 ${counts.buildingLayerFeatures} 个参考体块的立面窗格网格数量；createCampusScene 对参考数据集启用米制建筑细部比例与合批渲染（窗/墙/线脚合并、树木 InstancedMesh）；原始 color/floors/height_m 仍完整保留`,
      terrainNote: '水体 shore 浅滩环与 bays 子湾未单独输出几何（保留 bay 计数与 hasShoreRing 标记；完整原始几何保留在私有源数据快照中，不进入公开仓库）',
    },
    limitations: [
      '参考数据，非测绘成果；第三方影像/开放数据/手绘图逐栋目视对账，存在 ±2–5 m 或更大的轮廓近似误差。',
      '高度/层数为 estimated_placeholder 展示占位，不代表实测楼高。',
      `${counts.pendingConfirmation} 个源要素 pending_confirmation 标记保留，需校方/主人确认。`,
      '部分步道几何来自 OSM（ODbL-1.0，© OpenStreetMap contributors），对应要素保留 license/attribution 字段。',
      '主项目像素渲染为示意风格（程序化建筑/树木占位体块），不代表真实外观。',
    ],
    catalogue: {
      // 覆盖 getCampusSpatialLayers 对旧校园 catalogue 的默认回退，避免旧 POI/场地串入参考场景。
      pois: [],
      siteAreas: [],
      buildingMetadata: {},
      landmarkOverlays: (mapContext.landmarkOverlays || []).map(item => ({ ...item })),
      unlocatedNamedLandmarks: (buildingsGeoJSON.unlocatedNamedLandmarks || []).map(item => ({ ...item })),
    },
  }

  return {
    type: 'FeatureCollection',
    name: REFERENCE_CAMPUS_V2_DATASET_ID,
    metadata,
    features,
  }
}
