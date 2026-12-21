import * as THREE from 'three'
import { afterEach, describe, expect, it } from 'vitest'
import {
  formatReferenceCampusV2StatusText,
  getReferenceCampusV2FeatureCollection,
  getReferenceCampusV2Summary,
  hasActiveReferenceCampusV2FeatureCollection,
  resetReferenceCampusV2ActiveCollection,
  setReferenceCampusV2FeatureCollection,
  REFERENCE_CAMPUS_V2_ACCURACY_NOTE,
} from './referenceCampusV2.js'
import {
  convertReferenceCampusV2,
  createReferenceV2Transform,
  normalizeReferenceConfidence,
  REFERENCE_HEIGHT_DISPLAY_SCALE,
} from './convertReferenceCampusV2.js'
import { CAMPUS_PLAN_REFERENCE, resolveCampusWorldTransform } from '../campusLayout.js'
import { getCampusSpatialLayers, validateCampusGeoJSON } from '../campusGeoJSON.js'
import { auditCampusSceneFeatureCoverage, createCampusSceneRenderData, validateCampusSceneRenderData } from '../../../three/world/campus/campusSceneData.js'
import { createCampusScene } from '../../../three/world/campus/createCampusScene.js'
import { validateBuildingFootprint } from '../../../three/world/campus/campusAssetLibrary.js'
import { createReferenceCampusLod, REFERENCE_CAMPUS_LOD } from '../../../three/world/campus/campusReferenceLod.js'
import { referenceTreeColors, referenceBuildingColors } from '../../../three/world/campus/referenceCampusPalette.js'
import { getExampleReferenceCampusV2FeatureCollection } from './exampleReferenceCampusV2.js'
import {
  TEST_FEATURE_IDS,
  createReferenceCampusV2TestCollection,
  createReferenceCampusV2TestSources,
  getReferenceCampusV2TestCollection,
} from './referenceCampusV2.fixture.js'

describe('参考校园 v2 运行时数据入口（异步加载 + 内置降级）', () => {
  afterEach(() => {
    resetReferenceCampusV2ActiveCollection()
  })

  it('未加载时回退到仓库内置最小示例数据，页面不会崩溃', () => {
    resetReferenceCampusV2ActiveCollection()
    expect(hasActiveReferenceCampusV2FeatureCollection()).toBe(false)
    const example = getReferenceCampusV2FeatureCollection()
    expect(example.metadata.isExampleData).toBe(true)
    expect(example.metadata.isReferenceData).toBe(true)
    expect(example.metadata.surveyed).toBe(false)
    expect(example.features.length).toBeGreaterThan(0)
    expect(Array.isArray(example.metadata.counts)).toBe(false)
    expect(example.metadata.counts.totalFeatures).toBe(example.features.length)
    expect(formatReferenceCampusV2StatusText()).toContain('参考数据（非测绘）')
    // 示例数据也能通过主项目空间质检与渲染装配，保证接口失败时页面可用。
    const report = validateCampusGeoJSON(example)
    expect(report.valid).toBe(true)
    const renderReport = validateCampusSceneRenderData(example, createCampusSceneRenderData(example))
    expect(renderReport.valid).toBe(true)
  })

  it('设置激活数据后，getter 与 summary/status 文案读取当前 dataset 的 counts', () => {
    const fixture = getReferenceCampusV2TestCollection()
    setReferenceCampusV2FeatureCollection(fixture)
    expect(hasActiveReferenceCampusV2FeatureCollection()).toBe(true)
    expect(getReferenceCampusV2FeatureCollection()).toBe(fixture)
    expect(getReferenceCampusV2Summary()).toEqual(fixture.metadata.counts)
    expect(formatReferenceCampusV2StatusText(fixture.metadata.counts)).toBe(
      '参考数据（非测绘）：3 栋建筑 + 1 个校门 · 3 条道路 · 1 座桥 · 1 处水体 · 2 处绿地 · 3 棵树',
    )
    expect(formatReferenceCampusV2StatusText()).toBe(formatReferenceCampusV2StatusText(fixture.metadata.counts))
    // 非法对象不会污染激活数据。
    setReferenceCampusV2FeatureCollection({ type: 'Feature' })
    expect(hasActiveReferenceCampusV2FeatureCollection()).toBe(false)
  })
})

describe('校园参考数据 v2：转换器与主项目契约（测试 fixture）', () => {
  const collection = getReferenceCampusV2TestCollection()
  const counts = collection.metadata.counts
  const transform = collection.metadata.coordinateTransform
  const featuresOfType = featureType => collection.features.filter(feature => feature.properties.featureType === featureType)

  it('保留参考数据/非测绘口径与完整源要素计数', () => {
    expect(collection.type).toBe('FeatureCollection')
    expect(collection.name).toBe('reference-campus-v2')
    expect(collection.metadata.isReferenceData).toBe(true)
    expect(collection.metadata.surveyed).toBe(false)
    expect(collection.metadata.accuracyNote).toBe(REFERENCE_CAMPUS_V2_ACCURACY_NOTE)
    expect(collection.metadata.accuracyNote).toContain('非测绘')
    expect(collection.metadata.coordinateSystem).toBe('REFERENCE_CAMPUS_IMAGE_PIXEL')
    expect(counts).toMatchObject({
      sourceBuildingFeatures: 7,
      buildings: 3,
      gatesAsBuildingBlocks: 1,
      buildingLayerFeatures: 4,
      sportsFields: 2,
      plazas: 1,
      roads: 3,
      bridges: 1,
      roadLayerFeatures: 4,
      waterBodies: 1,
      greens: 2,
      trees: 3,
      landmarkOverlays: 1,
      boundary: 1,
      pendingConfirmation: 1,
    })
    expect(collection.features).toHaveLength(counts.totalFeatures)
    expect(formatReferenceCampusV2StatusText(counts)).toContain('参考数据（非测绘）')
    expect(formatReferenceCampusV2StatusText(counts)).toContain('3 棵树')

    // 角色出生点取广场中心，并落在 plaza 多边形内。
    const plaza = collection.features.find(feature => feature.id === TEST_FEATURE_IDS.plaza)
    expect(collection.metadata.spawnPixel).toHaveLength(2)
    const [sx, sy] = collection.metadata.spawnPixel
    const ring = plaza.geometry.coordinates[0]
    let inside = false
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i]
      const [xj, yj] = ring[j]
      if (((yi > sy) !== (yj > sy)) && (sx < ((xj - xi) * (sy - yi)) / (yj - yi) + xi)) inside = !inside
    }
    expect(inside).toBe(true)
  })

  it('每个要素都携带参考数据标注与主项目契约属性，并保留原始置信度', () => {
    const allowedConfidence = new Set(['low', 'medium', 'high'])
    for (const feature of collection.features) {
      const props = feature.properties
      expect(feature.type).toBe('Feature')
      expect(feature.id).toBeTruthy()
      expect(props.id).toBe(feature.id)
      expect(props.referenceData).toBe(true)
      expect(props.surveyed).toBe(false)
      expect(props.datasetId).toBe('reference-campus-v2')
      expect(props.verificationStatus).toBe('unverified')
      expect(allowedConfidence.has(props.confidence)).toBe(true)
      expect(props.source).toBeTruthy()
    }
    const ids = collection.features.map(feature => feature.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('建筑要素保留原始元数据，height 直接等于 height_m（1 世界单位 = 1 m）', () => {
    const museum = collection.features.find(feature => feature.id === TEST_FEATURE_IDS.museum)
    expect(museum).toBeTruthy()
    expect(museum.properties).toMatchObject({
      id: TEST_FEATURE_IDS.museum,
      name: '示例博物馆',
      featureType: 'building',
      category: 'culture',
      originalKind: 'culture',
      kind: 'culture',
      confidence: 'low',
      sourceConfidence: 'low',
      height_m: 16,
      height_status: 'estimated_placeholder',
      floors: 2,
      pending_confirmation: true,
      source: 'test_fixture',
      color: '#d8d1c2',
      isGateStructure: false,
      walkable: false,
      referenceData: true,
      surveyed: false,
    })
    expect(transform.verticalDisplayScale).toBe(REFERENCE_HEIGHT_DISPLAY_SCALE)
    expect(REFERENCE_HEIGHT_DISPLAY_SCALE).toBe(1)
    expect(transform.worldUnitsPerMeter).toBeCloseTo(1, 6)
    expect(museum.properties.height).toBeCloseTo(16, 6)
    expect(museum.geometry.type).toBe('Polygon')
    const library = collection.features.find(feature => feature.id === TEST_FEATURE_IDS.library)
    expect(library.properties.height_m).toBe(24)
    expect(library.properties.height).toBeCloseTo(24, 6)
    expect(library.properties.floors).toBe(6)
    // medium-high → medium、medium → medium，原始值保留在 sourceConfidence。
    const admin = collection.features.find(feature => feature.id === TEST_FEATURE_IDS.admin)
    expect(admin.properties.confidence).toBe('medium')
    expect(admin.properties.sourceConfidence).toBe('medium-high')
    const pending = featuresOfType('building').filter(feature => feature.properties.pending_confirmation === true)
    expect(pending).toHaveLength(1)
  })

  it('校门门楼 footprint 以 building 层低矮体块接入，保留 originalKind=gate', () => {
    const gates = featuresOfType('building').filter(feature => feature.properties.isGateStructure === true)
    expect(gates).toHaveLength(1)
    expect(gates.map(feature => feature.id)).toEqual([TEST_FEATURE_IDS.gate])
    for (const gate of gates) {
      expect(gate.geometry.type).toBe('Polygon')
      expect(gate.properties).toMatchObject({
        featureType: 'building',
        category: 'campus-gate',
        originalKind: 'gate',
        kind: 'gate',
        height_m: 6,
        isGateStructure: true,
        walkable: false,
      })
    }
  })

  it('平面场地映射为 sports / plaza 且不挤出高度', () => {
    expect(featuresOfType('sports')).toHaveLength(2)
    expect(featuresOfType('plaza')).toHaveLength(1)
    for (const feature of [...featuresOfType('sports'), ...featuresOfType('plaza')]) {
      expect(feature.geometry.type).toBe('Polygon')
      expect(feature.properties.walkable).toBe(true)
      expect(feature.properties.height).toBeUndefined()
      expect(feature.properties.height_m).toBe(0)
    }
    expect(featuresOfType('plaza').map(feature => feature.id)).toContain(TEST_FEATURE_IDS.plaza)
  })

  it('道路 / 桥梁 / 水体 / 绿地 / 树木 / 地标叠加均按契约转换并保留源属性', () => {
    const roads = featuresOfType('road')
    expect(roads).toHaveLength(4)
    const arterial = roads.find(feature => feature.id === TEST_FEATURE_IDS.arterialRoad)
    expect(arterial.geometry.type).toBe('LineString')
    expect(arterial.properties).toMatchObject({
      featureType: 'road',
      category: 'arterial',
      originalKind: 'arterial',
      width_m: 29,
      confidence: 'high',
      sourceConfidence: 'high',
      isBridge: false,
      source: 'test_fixture',
      walkable: true,
    })
    expect(arterial.properties.width).toBeCloseTo(29 * transform.scalePxPerMeter, 3)
    const path = roads.find(feature => feature.id === TEST_FEATURE_IDS.pathRoad)
    expect(path.properties.license).toBe('ODbL-1.0')
    expect(path.properties.attribution).toContain('OpenStreetMap')
    const bridges = roads.filter(feature => feature.properties.isBridge === true)
    expect(bridges).toHaveLength(1)
    expect(bridges.map(feature => feature.id)).toEqual([TEST_FEATURE_IDS.bridge])
    for (const bridge of bridges) {
      expect(bridge.properties).toMatchObject({ featureType: 'road', category: 'bridge', isBridge: true, walkable: true })
      expect(bridge.properties.width).toBeGreaterThan(0)
    }

    const water = featuresOfType('water')
    expect(water).toHaveLength(1)
    expect(water[0].properties).toMatchObject({
      featureType: 'water',
      category: 'water',
      confidence: 'medium',
      sourceConfidence: 'medium-high',
      baysCount: 3,
      hasShoreRing: true,
      walkable: false,
      source: 'test_fixture',
    })

    const greens = featuresOfType('green')
    expect(greens).toHaveLength(2)
    expect(greens.every(feature => feature.geometry.type === 'Polygon' && feature.properties.walkable === true)).toBe(true)

    const trees = featuresOfType('object')
    expect(trees).toHaveLength(3)
    const firstTree = trees[0]
    expect(firstTree.id).toBe(TEST_FEATURE_IDS.tree1)
    expect(firstTree.geometry.type).toBe('Point')
    expect(firstTree.properties).toMatchObject({
      featureType: 'object',
      objectType: 'tree',
      treeType: 'b',
      treeTypeName: '阔叶树',
      treeGroup: 'scatter',
      crownRadiusM: 3.4,
      heightM: 8.6,
      walkable: false,
      referenceData: true,
    })
    expect(firstTree.properties.scale).toBeCloseTo((2 * 3.4) / 1.8, 3)

    const pois = featuresOfType('poi')
    expect(pois).toHaveLength(1)
    expect(pois[0].id).toBe(TEST_FEATURE_IDS.landmark)
    expect(pois.every(feature => feature.geometry.type === 'Point')).toBe(true)
    expect(featuresOfType('boundary')).toHaveLength(1)
    expect(featuresOfType('boundary')[0].properties.originalKind).toBe('ground')
  })

  it('坐标采用统一等比线性映射：所有要素在同一坐标系、在 mapBounds 内且比例不变', () => {
    expect(transform.method).toBe('uniform-scale-linear-fit-into-map-bounds')
    expect(transform.sourceBoundsM).toMatchObject({ minX: -1000, maxX: 1000, minY: -500, maxY: 500, width: 2000, depth: 1000 })
    expect(transform.targetBoundsPx).toEqual(CAMPUS_PLAN_REFERENCE.mapBounds)
    expect(transform.worldUnitsPerMeter).toBeCloseTo(1, 6)
    expect(transform.worldUnitsPerPixel * transform.scalePxPerMeter).toBeCloseTo(1, 6)
    expect(collection.metadata.worldUnitsPerMeter).toBeCloseTo(1, 6)
    expect(collection.metadata.worldUnitsPerPixel).toBeCloseTo(transform.worldUnitsPerPixel, 6)
    const worldTransform = resolveCampusWorldTransform(collection)
    expect(worldTransform.isMetricReference).toBe(true)
    expect(worldTransform.worldUnitsPerMeter).toBeCloseTo(1, 6)
    const pixel = worldTransform.pixelToWorld(...collection.metadata.spawnPixel)
    expect(pixel.x).toBeCloseTo(collection.metadata.spawnWorld.x, 2)
    expect(pixel.z).toBeCloseTo(collection.metadata.spawnWorld.z, 2)

    const resolved = createReferenceV2Transform(createReferenceCampusV2TestSources())
    const a = resolved.meterToPixel([-1000, -500])
    const b = resolved.meterToPixel([1000, 500])
    expect(a[0]).toBeCloseTo(transform.offsetPx.x, 1)
    expect(a[1]).toBeCloseTo(transform.offsetPx.y, 1)
    expect((b[0] - a[0]) / 2000).toBeCloseTo(transform.scalePxPerMeter, 4)
    expect((b[1] - a[1]) / 1000).toBeCloseTo(transform.scalePxPerMeter, 4)

    const bounds = CAMPUS_PLAN_REFERENCE.mapBounds
    const visit = value => {
      if (!Array.isArray(value)) return
      if (typeof value[0] === 'number') {
        expect(value[0]).toBeGreaterThanOrEqual(bounds.left)
        expect(value[0]).toBeLessThanOrEqual(bounds.right)
        expect(value[1]).toBeGreaterThanOrEqual(bounds.top)
        expect(value[1]).toBeLessThanOrEqual(bounds.bottom)
        return
      }
      value.forEach(visit)
    }
    for (const feature of collection.features) visit(feature.geometry.coordinates)
  })

  it('置信度归一化保守映射并允许 sourceConfidence 保留原始分级', () => {
    expect(normalizeReferenceConfidence('high')).toBe('high')
    expect(normalizeReferenceConfidence('medium-high')).toBe('medium')
    expect(normalizeReferenceConfidence('low-medium')).toBe('low')
    expect(normalizeReferenceConfidence('low')).toBe('low')
    expect(normalizeReferenceConfidence(undefined)).toBe('low')
  })

  it('通过主项目空间数据质检（仅剩高置信未核验提示）与渲染数据契约校验', () => {
    const report = validateCampusGeoJSON(collection)
    expect(report.valid).toBe(true)
    expect(report.errorCount).toBe(0)
    expect(report.warnings.every(warning => warning.code === 'HIGH_CONFIDENCE_UNVERIFIED')).toBe(true)

    const renderData = createCampusSceneRenderData(collection)
    const renderReport = validateCampusSceneRenderData(collection, renderData)
    expect(renderReport.valid).toBe(true)
    expect(renderReport.errorCount).toBe(0)
    expect(renderReport.summary).toMatchObject({ buildings: 4, roads: 4, areas: 6, objects: 3 })

    const layers = getCampusSpatialLayers(collection)
    expect(layers.boundary).toBeTruthy()
    expect(layers.gates).toHaveLength(0)
    expect(layers.areas).toHaveLength(6)
    expect(layers.roads).toHaveLength(4)
    expect(layers.buildings).toHaveLength(4)
    expect(layers.objects).toHaveLength(3)
    // 不得回退到旧校园 hardcode POI / 场地目录。
    expect(layers.pois).toHaveLength(0)
    expect(layers.siteAreas).toHaveLength(0)
  })

  it('全部建筑/校门多边形满足主项目 footprint 校验（可安全生成挤出体块）', () => {
    const buildings = getCampusSpatialLayers(collection).buildings
    for (const building of buildings) {
      const result = validateBuildingFootprint(building.polygon)
      expect(result.valid, `${building.id}: ${result.errors?.join('；')}`).toBe(true)
    }
  })

  it('可被 createCampusScene 装配且通过场景覆盖审计', () => {
    const scene = createCampusScene(THREE, collection)
    const layers = createCampusSceneRenderData(collection).layers
    const audit = auditCampusSceneFeatureCoverage(layers, scene)
    expect(audit.valid).toBe(true)
    expect(audit.errorCount).toBe(0)
    expect(audit.summary).toEqual({
      buildings: { expected: 4, rendered: 4 },
      roads: { expected: 4, rendered: 4 },
      areas: { expected: 6, rendered: 6 },
      objects: { expected: 3, rendered: 3 },
    })
    const bounds = scene.userData.contentBounds
    expect(bounds.width).toBeGreaterThan(1900)
    expect(bounds.width).toBeLessThanOrEqual(collection.metadata.worldSize.width + 0.01)
    expect(bounds.depth).toBeGreaterThan(900)
    expect(bounds.depth).toBeLessThanOrEqual(collection.metadata.worldSize.depth + 0.01)
    expect(Math.abs(bounds.centerX)).toBeLessThan(0.5)
    expect(Math.abs(bounds.centerZ)).toBeLessThan(0.5)
    expect(scene.userData.worldTransform.isMetricReference).toBe(true)
    expect(scene.userData.playerSpawn.x).toBeCloseTo(collection.metadata.spawnWorld.x, 1)
    expect(scene.userData.playerSpawn.z).toBeCloseTo(collection.metadata.spawnWorld.z, 1)

    const character = scene.getObjectByName('PixelExplorerSprite')
    const characterSize = new THREE.Box3().setFromObject(character).getSize(new THREE.Vector3())
    expect(characterSize.y).toBeGreaterThan(2.0)
    expect(characterSize.y).toBeLessThan(2.3)

    const museumFeature = collection.features.find(feature => feature.id === TEST_FEATURE_IDS.museum)
    const museumRing = museumFeature.geometry.coordinates[0]
    const ringXs = museumRing.map(point => point[0])
    const ringYs = museumRing.map(point => point[1])
    const museumWorldWidth = (Math.max(...ringXs) - Math.min(...ringXs)) * transform.worldUnitsPerPixel
    const museumWorldDepth = (Math.max(...ringYs) - Math.min(...ringYs)) * transform.worldUnitsPerPixel
    const museumGroup = scene.children.find(child => child.userData?.buildingId === TEST_FEATURE_IDS.museum)
    expect(museumGroup).toBeTruthy()
    expect(museumGroup.userData.buildingHeight).toBeCloseTo(16, 6)
    const museumBounds = new THREE.Box3().setFromObject(museumGroup).getSize(new THREE.Vector3())
    expect(Math.abs(museumBounds.x - museumWorldWidth)).toBeLessThan(2)
    expect(Math.abs(museumBounds.z - museumWorldDepth)).toBeLessThan(2)
  })

  it('参考底景建筑墙/屋顶按色板规则取色，道路/水面使用纯色材质', () => {
    const scene = createCampusScene(THREE, collection)
    const wallColors = {}
    const roofColors = {}
    const roadColors = {}
    const waterColors = {}
    let wallCount = 0
    let roofCount = 0
    let texturedWalls = 0
    let texturedRoads = 0
    let texturedWaters = 0
    scene.traverse(object => {
      if (!object.isMesh || !object.material) return
      const material = object.material
      const color = material.color?.getHexString?.() || ''
      if (object.userData?.objectType === 'building-wall') {
        wallCount += 1
        wallColors[color] = (wallColors[color] || 0) + 1
        if (material.map) texturedWalls += 1
      }
      if (object.userData?.objectType === 'building-roof') {
        roofCount += 1
        roofColors[color] = (roofColors[color] || 0) + 1
      }
      if (String(object.name).startsWith('pixel-road-surface-')) {
        roadColors[color] = (roadColors[color] || 0) + 1
        if (material.map) texturedRoads += 1
      }
      if (String(object.name).endsWith('-water')) {
        waterColors[color] = (waterColors[color] || 0) + 1
        if (material.map) texturedWaters += 1
      }
    })
    expect(wallCount).toBe(4)
    expect(texturedWalls).toBe(0)
    expect(roofCount).toBe(4)
    expect(wallColors['5f8792']).toBe(1) // library
    expect(wallColors['d8c9b6']).toBe(1) // culture
    expect(wallColors['d8c7a7']).toBe(1) // gate
    expect(roofColors['c9d3d2']).toBe(1)
    expect(roofColors['5d5248']).toBe(1)
    expect(roofColors['8b6d57']).toBe(1)
    // 与色板规则一致（示例行政楼默认色板）。
    const adminColors = referenceBuildingColors(TEST_FEATURE_IDS.admin, 'admin')
    expect(wallColors[adminColors.wall.slice(1)] || 0).toBeGreaterThanOrEqual(1)
    expect(roadColors['8e8c85']).toBeGreaterThanOrEqual(1) // arterial
    expect(roadColors['bfae8b']).toBeGreaterThanOrEqual(1) // bridge
    expect(waterColors).toEqual({ '2f849f': 1 })
    expect(texturedRoads).toBe(0)
    expect(texturedWaters).toBe(0)
    const ground = scene.getObjectByName('campus-ground-plain')
    expect(ground?.material?.color?.getHexString()).toBe('93ab7d')
    expect(ground?.material?.map).toBeFalsy()
  })

  it('参考底景绿地/广场/运动场/树木使用统一调色板，树冠实例色按规则取色', () => {
    const scene = createCampusScene(THREE, collection)
    const materialColorOf = name => {
      const material = scene.getObjectByName(name)?.material
      return material?.color ? '#' + material.color.getHexString() : ''
    }
    expect(materialColorOf('area-green-example-island')).toBe('#86ad6e')
    expect(materialColorOf('area-green-example-woodland')).toBe('#4f7e55')
    expect(materialColorOf('area-bld-example-plaza')).toBe('#d9cfb8')
    expect(materialColorOf('area-bld-ne-stadium-earth')).toBe('#b56d58')
    expect(materialColorOf('area-bld-volleyball-earth')).toBe('#668d70')
    const featureMeshColors = featureId => {
      const colors = []
      scene.traverse(object => {
        if (object.isMesh && object.userData?.featureId === featureId && object.material?.color) {
          colors.push('#' + object.material.color.getHexString())
        }
      })
      return colors
    }
    expect(featureMeshColors(TEST_FEATURE_IDS.stadium)).toEqual(expect.arrayContaining(['#b56d58', '#5f8d69']))
    expect(featureMeshColors(TEST_FEATURE_IDS.volleyball)).not.toContain('#5f8d69')
    const trunkMesh = scene.getObjectByName('metric-tree-trunk-instances')
    expect(trunkMesh?.material?.color?.getHexString()).toBe('6e5641')
    expect(trunkMesh?.count).toBe(3)
    const crownVariant0 = scene.getObjectByName('metric-tree-instances-variant-0')
    const crownVariant1 = scene.getObjectByName('metric-tree-instances-variant-1')
    expect(crownVariant0?.material?.color?.getHexString()).toBe('ffffff')
    expect(crownVariant0?.instanceColor).toBeTruthy()
    expect(crownVariant1?.instanceColor).toBeTruthy()
    const instanceHex = (mesh, index) => new THREE.Color().fromBufferAttribute(mesh.instanceColor, index).getHexString()
    expect(crownVariant0.userData.instanceFeatureIds).toEqual(['tree-0001', 'tree-0003'])
    expect(crownVariant1.userData.instanceFeatureIds).toEqual(['tree-0002'])
    expect(instanceHex(crownVariant0, 0)).toBe(referenceTreeColors({ index: 0, group: 'scatter', type: 'b' }).crown.slice(1))
    expect(instanceHex(crownVariant1, 0)).toBe(referenceTreeColors({ index: 1, group: 'scatter', type: 'e' }).crown.slice(1))
    expect(instanceHex(crownVariant0, 1)).toBe(referenceTreeColors({ index: 2, group: 'scatter', type: 'f' }).crown.slice(1))
  })

  it('参考场景使用 InstancedMesh 树木与按材质合批的建筑部件（draw call 优化）', () => {
    const scene = createCampusScene(THREE, collection)
    let regularMeshes = 0
    let instancedMeshes = 0
    const instancedNames = []
    scene.traverse(object => {
      if (object.isInstancedMesh) {
        instancedMeshes += 1
        instancedNames.push(object.name)
      } else if (object.isMesh) {
        regularMeshes += 1
      }
    })
    expect(instancedMeshes).toBe(4)
    expect(instancedNames).toContain('metric-tree-instances-variant-0')
    expect(instancedNames).toContain('metric-tree-instances-variant-1')
    expect(instancedNames).toContain('metric-tree-trunk-instances')
    expect(instancedNames).toContain('metric-tree-shadow-instances')
    const treeNodes = scene.children.filter(child => child.userData?.featureCategory === 'objects')
    expect(treeNodes).toHaveLength(3)
    expect(treeNodes.every(node => node.userData.instancedRenderable === true)).toBe(true)
    expect(treeNodes.every(node => node.userData.collisionRadius > 0.2 && node.userData.collisionRadius < 1)).toBe(true)

    const treeInstanceMeshes = scene.children.filter(child => (
      child.isInstancedMesh && String(child.name).startsWith('metric-tree-instances-variant-')
    ))
    expect(treeInstanceMeshes).toHaveLength(2)
    const mappedTreeIds = treeInstanceMeshes.flatMap(mesh => mesh.userData.instanceFeatureIds || [])
    expect(mappedTreeIds).toHaveLength(3)
    expect(new Set(mappedTreeIds).size).toBe(3)
    const treeShadowMesh = scene.children.find(child => child.name === 'metric-tree-shadow-instances')
    expect(treeShadowMesh.userData.selectionIgnore).toBe(true)

    const foundations = scene.children.filter(child => String(child.name).startsWith('building-foundation-'))
    expect(foundations).toHaveLength(4)
    expect(foundations.every(foundation => (
      foundation.userData.featureId === foundation.name.replace('building-foundation-', '')
      && foundation.userData.featureCategory === 'buildings'
      && foundation.userData.buildingId === undefined
    ))).toBe(true)

    const museumGroup = scene.children.find(child => child.userData?.buildingId === TEST_FEATURE_IDS.museum)
    expect(museumGroup.children.some(child => child.userData?.objectType === 'building-window')).toBe(true)
    expect(museumGroup.children.some(child => child.userData?.objectType === 'building-window-frame')).toBe(true)
    expect(museumGroup.children.filter(child => child.userData?.objectType === 'building-window').length).toBe(1)
    expect(museumGroup.children.filter(child => child.userData?.objectType === 'building-window-frame').length).toBe(1)
    expect(regularMeshes).toBeLessThan(300)
  })

  it('按相机距离分档 LOD：总览仅保留建筑体量，近景恢复窗与装饰', () => {
    const scene = createCampusScene(THREE, collection)
    const lod = createReferenceCampusLod(THREE, scene)
    expect(lod.buildingCount).toBe(4)
    const museumGroup = scene.children.find(child => child.userData?.buildingId === TEST_FEATURE_IDS.museum)
    const museumCenter = new THREE.Box3().setFromObject(museumGroup).getCenter(new THREE.Vector3())
    const windowMesh = museumGroup.children.find(child => child.userData?.objectType === 'building-window')
    const frameMesh = museumGroup.children.find(child => child.userData?.objectType === 'building-window-frame')
    const wallMesh = museumGroup.children.find(child => child.userData?.objectType === 'building-wall')
    const roofMesh = museumGroup.children.find(child => child.userData?.objectType === 'building-roof')

    expect(lod.update(new THREE.Vector3(0, 5000, 5000))).toBe(true)
    let stats = lod.getStats()
    expect(stats.farBuildings).toBe(stats.buildingCount)
    expect(stats.nearBuildings).toBe(0)
    expect(windowMesh.visible).toBe(false)
    expect(frameMesh.visible).toBe(false)
    expect(wallMesh.visible).toBe(true)
    expect(roofMesh.visible).toBe(true)
    expect(stats.detailMeshesVisible).toBe(0)

    const midCamera = museumCenter.clone().add(new THREE.Vector3(0, 0, REFERENCE_CAMPUS_LOD.nearDistance + 200))
    lod.update(midCamera)
    expect(windowMesh.visible).toBe(true)
    expect(frameMesh.visible).toBe(false)

    const nearCamera = museumCenter.clone().add(new THREE.Vector3(0, 30, 30))
    expect(lod.update(nearCamera)).toBe(true)
    stats = lod.getStats()
    expect(stats.nearBuildings).toBeGreaterThan(0)
    expect(windowMesh.visible).toBe(true)
    expect(frameMesh.visible).toBe(true)
    expect(lod.update(nearCamera)).toBe(false)
  })

  it('转换器是无副作用的纯函数，可对任意传入快照复现', () => {
    const sources = createReferenceCampusV2TestSources()
    const first = convertReferenceCampusV2(sources)
    const second = convertReferenceCampusV2(sources)
    expect(second.metadata.counts).toEqual(first.metadata.counts)
    expect(second.features[0].geometry).toEqual(first.features[0].geometry)
    expect(second.features.length).toBe(first.features.length)
    const fresh = createReferenceCampusV2TestCollection()
    expect(fresh.metadata.counts).toEqual(first.metadata.counts)
    expect(getExampleReferenceCampusV2FeatureCollection().metadata.isExampleData).toBe(true)
  })
})
