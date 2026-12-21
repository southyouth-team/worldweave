import { convertReferenceCampusV2 } from './convertReferenceCampusV2.js'

/**
 * 测试专用合成参考校园数据 fixture（不依赖真实参考校园数据文件）。
 * 覆盖建筑/校门/运动场/广场/水体/绿地/道路/桥梁/树木/地标叠加/边界等要素类型，
 * 坐标与名称均为合成数据。
 */
export const TEST_FEATURE_IDS = Object.freeze({
  museum: 'bld-museum',
  admin: 'bld-admin',
  library: 'bld-library',
  gate: 'bld-example-gate',
  stadium: 'bld-ne-stadium',
  volleyball: 'bld-volleyball',
  plaza: 'bld-example-plaza',
  arterialRoad: 'road-test-arterial',
  mainRoad: 'road-test-main',
  pathRoad: 'road-test-path',
  bridge: 'bridge-example',
  water: 'water-example-lake',
  greenIsland: 'green-example-island',
  greenWoodland: 'green-example-woodland',
  tree1: 'tree-0001',
  tree2: 'tree-0002',
  tree3: 'tree-0003',
  landmark: 'poi-example-landmark',
})

function polygonFeature(id, name, kind, ring, properties = {}) {
  return {
    type: 'Feature',
    id,
    properties: {
      id,
      name,
      kind,
      source: 'test_fixture',
      ...properties,
    },
    geometry: { type: 'Polygon', coordinates: [ring] },
  }
}

/** 构造合成源数据（campus-local 米制 + map-context），供 convertReferenceCampusV2 使用。 */
export function createReferenceCampusV2TestSources() {
  const buildingsGeoJSON = {
    type: 'FeatureCollection',
    createdAt: '2026-01-01T00:00:00.000Z',
    crsNote: 'test-fixture campus-local metric',
    features: [
      polygonFeature(
        TEST_FEATURE_IDS.museum,
        '示例博物馆',
        'culture',
        [[-800, -300], [-700, -300], [-700, -220], [-800, -220], [-800, -300]],
        {
          height_m: 16,
          floors: 2,
          confidence: 'low',
          pending_confirmation: true,
          area_m2_approx: 2100,
          description: '示例博物馆楼组',
          color: '#d8d1c2',
        },
      ),
      polygonFeature(
        TEST_FEATURE_IDS.admin,
        '示例行政楼',
        'admin',
        [[-600, -300], [-500, -300], [-500, -240], [-600, -240], [-600, -300]],
        { height_m: 20, floors: 4, confidence: 'medium-high' },
      ),
      polygonFeature(
        TEST_FEATURE_IDS.library,
        '示例图书馆',
        'library',
        [[-300, -300], [-220, -300], [-220, -250], [-300, -250], [-300, -300]],
        { height_m: 24, floors: 6, confidence: 'medium' },
      ),
      polygonFeature(
        TEST_FEATURE_IDS.gate,
        '示例校门',
        'gate',
        [[600, 100], [660, 100], [660, 130], [600, 130], [600, 100]],
        { height_m: 6, floors: 1, confidence: 'low' },
      ),
      polygonFeature(
        TEST_FEATURE_IDS.stadium,
        '示例体育场',
        'sports-field',
        [[300, -400], [480, -400], [480, -300], [300, -300], [300, -400]],
        { height_m: 0, surface: 'track', color: '#b56d58', confidence: 'high' },
      ),
      polygonFeature(
        TEST_FEATURE_IDS.volleyball,
        '示例排球场',
        'sports-field',
        [[300, -250], [370, -250], [370, -200], [300, -200], [300, -250]],
        { height_m: 0, surface: 'ground', color: '#668d70', confidence: 'low' },
      ),
      polygonFeature(
        TEST_FEATURE_IDS.plaza,
        '示例广场',
        'plaza',
        [[-60, -40], [60, -40], [60, 40], [-60, 40], [-60, -40]],
        {
          height_m: 0,
          color: '#d9cfb8',
          confidence: 'low',
          centroid_local_m: [0, 0],
        },
      ),
    ],
    unlocatedNamedLandmarks: [
      { id: 'landmark-example-unlocated', name: '示例未定位地标', category: 'building' },
    ],
  }

  const mapContext = {
    inventoryVersion: 'test-fixture-v1',
    coordinateSystem: {
      originWgs84: null,
      note: 'test-fixture',
    },
    sources: [
      { id: 'fixture-source', title: '测试 fixture 合成数据', role: '单元测试' },
    ],
    ground: [
      {
        id: 'campus-ground',
        name: '校园用地',
        kind: 'ground',
        confidence: 'medium',
        source: 'test_fixture',
        local: [[-1000, -500], [1000, -500], [1000, 500], [-1000, 500], [-1000, -500]],
      },
    ],
    water: [
      {
        id: TEST_FEATURE_IDS.water,
        name: '示例湖',
        kind: 'lake',
        confidence: 'medium-high',
        source: 'test_fixture',
        centroid_local: [550, 200],
        local: [[400, 100], [700, 100], [700, 300], [400, 300], [400, 100]],
        shore: [[380, 80], [720, 80], [720, 320], [380, 320], [380, 80]],
        bays: [{ id: 'bay-1' }, { id: 'bay-2' }, { id: 'bay-3' }],
      },
    ],
    greens: [
      {
        id: TEST_FEATURE_IDS.greenIsland,
        name: '示例湖心岛',
        kind: 'island',
        confidence: 'medium',
        source: 'test_fixture',
        centroid_local: [-850, 250],
        local: [[-900, 200], [-800, 200], [-800, 300], [-900, 300], [-900, 200]],
      },
      {
        id: TEST_FEATURE_IDS.greenWoodland,
        name: '示例林地',
        kind: 'woodland',
        confidence: 'low',
        source: 'test_fixture',
        centroid_local: [-800, 140],
        local: [[-900, 100], [-700, 100], [-700, 180], [-900, 180], [-900, 100]],
      },
    ],
    roads: [
      {
        id: TEST_FEATURE_IDS.arterialRoad,
        name: '示例主干道',
        kind: 'arterial',
        width_m: 29,
        confidence: 'high',
        source: 'test_fixture',
        local: [[-900, -450], [-400, -450], [0, -100]],
      },
      {
        id: TEST_FEATURE_IDS.mainRoad,
        name: '示例道路',
        kind: 'road',
        width_m: 12,
        confidence: 'medium',
        source: 'test_fixture',
        local: [[-400, -450], [200, -450]],
      },
      {
        id: TEST_FEATURE_IDS.pathRoad,
        name: '示例步道',
        kind: 'path',
        width_m: 4,
        confidence: 'low',
        source: 'test_fixture',
        license: 'ODbL-1.0',
        attribution: '© OpenStreetMap contributors',
        local: [[-200, 150], [200, 150]],
      },
    ],
    bridges: [
      {
        id: TEST_FEATURE_IDS.bridge,
        name: '示例桥',
        kind: 'stone-bridge',
        width_m: 8,
        confidence: 'medium',
        source: 'test_fixture',
        local: [[-100, 150], [100, 150]],
      },
    ],
    trees: {
      groups: [{ id: 'scatter', name: '散植' }],
      items: [
        [-650, 50, 3.4, 8.6, 'b', 'scatter'],
        [-630, 70, 3.0, 7.5, 'e', 'scatter'],
        [-610, 50, 3.2, 8.0, 'f', 'scatter'],
      ],
    },
    landmarkOverlays: [
      {
        id: TEST_FEATURE_IDS.landmark,
        name: '示例地标',
        kind: 'landmark',
        description: '示例地标描述',
        local: [-500, 250],
      },
    ],
  }

  return { buildingsGeoJSON, mapContext }
}

/** 每次返回一份新的转换后测试 FeatureCollection。 */
export function createReferenceCampusV2TestCollection(options = {}) {
  return convertReferenceCampusV2({ ...createReferenceCampusV2TestSources(), ...options })
}

let cachedTestCollection = null

/** 返回缓存的测试 FeatureCollection（只读使用）。 */
export function getReferenceCampusV2TestCollection() {
  if (!cachedTestCollection) cachedTestCollection = createReferenceCampusV2TestCollection()
  return cachedTestCollection
}
