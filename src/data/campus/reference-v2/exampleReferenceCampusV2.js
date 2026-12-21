/**
 * 仓库内置的最小示例/降级参考校园数据。
 *
 * 真实参考校园数据已迁移到后端数据库 campus_reference_dataset，由
 * GET /api/v1/campus-reference/v2 公开下发。公开仓库只保留这份极小的合成示例，
 * 用于接口不可用或表为空时保证页面仍可正常打开、引擎能初始化。
 * 所有坐标、名称均为合成占位，不代表任何真实校园。
 */
const MAP_BOUNDS = Object.freeze({ left: 153, top: 49, right: 844, bottom: 466 })
const IMAGE_WIDTH = 1000
const IMAGE_HEIGHT = 500
const WORLD_UNITS_PER_PIXEL = 1
const CENTER_PX = Object.freeze({
  x: (MAP_BOUNDS.left + MAP_BOUNDS.right) / 2,
  y: (MAP_BOUNDS.top + MAP_BOUNDS.bottom) / 2,
})
const SPAWN_PIXEL = Object.freeze([500, 260])
const SPAWN_WORLD = Object.freeze({
  x: (SPAWN_PIXEL[0] - CENTER_PX.x) * WORLD_UNITS_PER_PIXEL,
  z: (SPAWN_PIXEL[1] - CENTER_PX.y) * WORLD_UNITS_PER_PIXEL,
})

const DATASET_ID = 'reference-campus-v2-example'
const SOURCE = 'bundled-example-data'
const ACCURACY_NOTE = '示例/降级数据（非真实校园、非测绘成果）：仅用于参考校园接口不可用或暂无数据时保持页面可用。'

function baseProperties(id, name, featureType, extra = {}) {
  return {
    id,
    name,
    featureType,
    confidence: 'low',
    verificationStatus: 'unverified',
    qualityStatus: 'unverified',
    referenceData: true,
    surveyed: false,
    datasetId: DATASET_ID,
    source: SOURCE,
    ...extra,
  }
}

function buildFeatures() {
  return [
    {
      type: 'Feature',
      id: 'example-boundary',
      properties: baseProperties('example-boundary', '示例校园边界', 'boundary', {
        category: 'campus-ground',
        originalKind: 'ground',
        confidence: 'medium',
        walkable: true,
      }),
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [MAP_BOUNDS.left, MAP_BOUNDS.top],
          [MAP_BOUNDS.right, MAP_BOUNDS.top],
          [MAP_BOUNDS.right, MAP_BOUNDS.bottom],
          [MAP_BOUNDS.left, MAP_BOUNDS.bottom],
          [MAP_BOUNDS.left, MAP_BOUNDS.top],
        ]],
      },
    },
    {
      type: 'Feature',
      id: 'example-building-1',
      properties: baseProperties('example-building-1', '示例建筑', 'building', {
        category: 'academic',
        originalKind: 'academic',
        kind: 'academic',
        template: '教学楼',
        wall: 'wallCream',
        windowDensity: 0.35,
        height_m: 12,
        height_status: 'estimated_placeholder',
        estimatedHeight: true,
        height: 12,
        floors: 3,
        isGateStructure: false,
        walkable: false,
      }),
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [220, 90], [300, 90], [300, 150], [220, 150], [220, 90],
        ]],
      },
    },
    {
      type: 'Feature',
      id: 'example-sports-field',
      properties: baseProperties('example-sports-field', '示例运动场', 'sports', {
        category: 'sports-field',
        originalKind: 'sports-field',
        areaType: 'sports-field',
        surface: 'ground',
        color: '#668d70',
        height_m: 0,
        heightWorld: 0,
        walkable: true,
      }),
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [600, 90], [740, 90], [740, 170], [600, 170], [600, 90],
        ]],
      },
    },
    {
      type: 'Feature',
      id: 'example-plaza',
      properties: baseProperties('example-plaza', '示例广场', 'plaza', {
        category: 'plaza',
        originalKind: 'plaza',
        areaType: 'plaza',
        color: '#d9cfb8',
        height_m: 0,
        heightWorld: 0,
        walkable: true,
      }),
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [430, 200], [570, 200], [570, 320], [430, 320], [430, 200],
        ]],
      },
    },
    {
      type: 'Feature',
      id: 'example-water',
      properties: baseProperties('example-water', '示例水体', 'water', {
        category: 'water',
        originalKind: 'lake',
        confidence: 'medium',
        walkable: false,
      }),
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [320, 300], [420, 300], [420, 400], [320, 400], [320, 300],
        ]],
      },
    },
    {
      type: 'Feature',
      id: 'example-green',
      properties: baseProperties('example-green', '示例绿地', 'green', {
        category: 'vegetation',
        originalKind: 'garden',
        kind: 'garden',
        walkable: true,
      }),
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [560, 340], [740, 340], [740, 440], [560, 440], [560, 340],
        ]],
      },
    },
    {
      type: 'Feature',
      id: 'example-road',
      properties: baseProperties('example-road', '示例道路', 'road', {
        category: 'road',
        originalKind: 'road',
        width: 10,
        width_m: 10,
        isBridge: false,
        walkable: true,
      }),
      geometry: {
        type: 'LineString',
        coordinates: [[180, 250], [390, 250], [430, 330]],
      },
    },
    {
      type: 'Feature',
      id: 'tree-0001',
      properties: baseProperties('tree-0001', '阔叶树', 'object', {
        objectType: 'tree',
        category: 'tree',
        treeType: 'b',
        treeTypeName: '阔叶树',
        crownRadiusM: 3.4,
        heightM: 8.6,
        treeGroup: 'example',
        treeGroupName: '示例树群',
        scale: 3.778,
        rotation: 0,
        confidence: 'medium',
        walkable: false,
      }),
      geometry: { type: 'Point', coordinates: [700, 230] },
    },
    {
      type: 'Feature',
      id: 'tree-0002',
      properties: baseProperties('tree-0002', '常绿树', 'object', {
        objectType: 'tree',
        category: 'tree',
        treeType: 'e',
        treeTypeName: '常绿树',
        crownRadiusM: 3.0,
        heightM: 7.5,
        treeGroup: 'example',
        treeGroupName: '示例树群',
        scale: 3.333,
        rotation: 0,
        confidence: 'medium',
        walkable: false,
      }),
      geometry: { type: 'Point', coordinates: [680, 240] },
    },
  ]
}

function buildExampleCollection() {
  const features = buildFeatures()
  const countBy = predicate => features.filter(predicate).length
  const counts = {
    sourceBuildingFeatures: 1,
    buildings: countBy(feature => feature.properties.featureType === 'building' && feature.properties.isGateStructure !== true),
    gatesAsBuildingBlocks: 0,
    buildingLayerFeatures: countBy(feature => feature.properties.featureType === 'building'),
    sportsFields: countBy(feature => feature.properties.featureType === 'sports'),
    plazas: countBy(feature => feature.properties.featureType === 'plaza'),
    roads: countBy(feature => feature.properties.featureType === 'road' && feature.properties.isBridge !== true),
    bridges: 0,
    roadLayerFeatures: countBy(feature => feature.properties.featureType === 'road'),
    waterBodies: countBy(feature => feature.properties.featureType === 'water'),
    greens: countBy(feature => feature.properties.featureType === 'green'),
    trees: countBy(feature => feature.properties.featureType === 'object' && feature.properties.objectType === 'tree'),
    landmarkOverlays: 0,
    boundary: countBy(feature => feature.properties.featureType === 'boundary'),
    totalFeatures: features.length,
    pendingConfirmation: 0,
  }
  const mapWidthPx = MAP_BOUNDS.right - MAP_BOUNDS.left
  const mapDepthPx = MAP_BOUNDS.bottom - MAP_BOUNDS.top
  return {
    type: 'FeatureCollection',
    name: DATASET_ID,
    metadata: {
      id: DATASET_ID,
      name: '校园参考数据示例（仓库内置降级占位）',
      version: '0.0.0-example',
      coordinateSystem: 'REFERENCE_CAMPUS_IMAGE_PIXEL',
      coordinateUnit: 'pixel',
      width: IMAGE_WIDTH,
      height: IMAGE_HEIGHT,
      bounds: { ...MAP_BOUNDS },
      worldUnitsPerPixel: WORLD_UNITS_PER_PIXEL,
      worldUnitsPerMeter: 1,
      worldSize: {
        width: mapWidthPx * WORLD_UNITS_PER_PIXEL,
        depth: mapDepthPx * WORLD_UNITS_PER_PIXEL,
      },
      source: 'bundled-example-data',
      sourceDataset: 'bundled-example',
      sourceDatasetVersion: 'example',
      isReferenceData: true,
      isExampleData: true,
      surveyed: false,
      referenceOnly: true,
      accuracyNote: ACCURACY_NOTE,
      coordinateTransform: {
        method: 'uniform-scale-linear-fit-into-map-bounds',
        sourceBoundsM: {
          minX: MAP_BOUNDS.left,
          maxX: MAP_BOUNDS.right,
          minY: MAP_BOUNDS.top,
          maxY: MAP_BOUNDS.bottom,
          width: mapWidthPx,
          depth: mapDepthPx,
        },
        targetBoundsPx: { ...MAP_BOUNDS },
        scalePxPerMeter: 1,
        offsetPx: { x: 0, y: 0 },
        originMetricM: { x: 0, y: 0 },
        worldUnitsPerPixel: WORLD_UNITS_PER_PIXEL,
        worldUnitsPerMeter: 1,
        verticalDisplayScale: 1,
        worldSize: {
          width: mapWidthPx * WORLD_UNITS_PER_PIXEL,
          depth: mapDepthPx * WORLD_UNITS_PER_PIXEL,
        },
      },
      counts,
      spawnPixel: [...SPAWN_PIXEL],
      spawnMetricM: [...SPAWN_PIXEL],
      spawnWorld: { ...SPAWN_WORLD },
      spawnNote: '示例/降级数据出生点为合成坐标，非真实校园定位。',
      sources: [{
        id: 'bundled-example-reference-campus-v2',
        title: '仓库内置最小示例数据',
        role: '接口不可用或无数据时的降级占位',
      }],
      methodNotes: {
        example: '合成示例要素，仅覆盖建筑/运动场/广场/道路/水体/绿地/树木等基础类型。',
      },
      limitations: [
        '示例/降级数据，非真实校园数据，非测绘成果。',
        '接口恢复且数据库已灌入真实参考数据后，刷新页面即可加载真实数据。',
      ],
      catalogue: {
        pois: [],
        siteAreas: [],
        buildingMetadata: {},
        landmarkOverlays: [],
        unlocatedNamedLandmarks: [],
      },
    },
    features,
  }
}

let cachedExampleCollection = null

/** 返回仓库内置的最小示例/降级 FeatureCollection（同一实例缓存）。 */
export function getExampleReferenceCampusV2FeatureCollection() {
  if (!cachedExampleCollection) cachedExampleCollection = buildExampleCollection()
  return cachedExampleCollection
}

/** 构建一份新的示例 FeatureCollection（测试或需要隔离修改时使用）。 */
export function createExampleReferenceCampusV2FeatureCollection() {
  return buildExampleCollection()
}
