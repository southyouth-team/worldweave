import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import {
  formatReferenceCampusV2StatusText,
  getReferenceCampusV2FeatureCollection,
  getReferenceCampusV2Summary,
  REFERENCE_CAMPUS_V2_ACCURACY_NOTE,
  REFERENCE_CAMPUS_V2_SOURCES,
} from './referenceCampusV2.js'
import { convertReferenceCampusV2, createReferenceV2Transform, normalizeReferenceConfidence, REFERENCE_HEIGHT_DISPLAY_SCALE } from './convertReferenceCampusV2.js'
import { CAMPUS_PLAN_REFERENCE, resolveCampusWorldTransform } from '../campusLayout.js'
import { getCampusSpatialLayers, validateCampusGeoJSON } from '../campusGeoJSON.js'
import { auditCampusSceneFeatureCoverage, createCampusSceneRenderData, validateCampusSceneRenderData } from '../../../three/world/campus/campusSceneData.js'
import { createCampusScene } from '../../../three/world/campus/createCampusScene.js'
import { validateBuildingFootprint } from '../../../three/world/campus/campusAssetLibrary.js'
import { createReferenceCampusLod, REFERENCE_CAMPUS_LOD } from '../../../three/world/campus/campusReferenceLod.js'

describe('校园参考数据 v2：registered-campus-v2 → 主项目 FeatureCollection', () => {
  const collection = getReferenceCampusV2FeatureCollection()
  const counts = getReferenceCampusV2Summary()
  const transform = collection.metadata.coordinateTransform
  const featuresOfType = featureType => collection.features.filter(feature => feature.properties.featureType === featureType)

  it('保留参考数据/非测绘口径与完整源要素计数', () => {
    expect(collection.type).toBe('FeatureCollection')
    expect(collection.name).toBe('reference-campus-v2')
    expect(collection.metadata.isReferenceData).toBe(true)
    expect(collection.metadata.surveyed).toBe(false)
    expect(collection.metadata.accuracyNote).toBe(REFERENCE_CAMPUS_V2_ACCURACY_NOTE)
    expect(collection.metadata.accuracyNote).toContain('非测绘')
    expect(collection.metadata.coordinateSystem).toBe('NCGXY_REFERENCE_IMAGE_PIXEL')
    expect(counts).toMatchObject({
      sourceBuildingFeatures: 96,
      buildings: 85,
      gatesAsBuildingBlocks: 4,
      buildingLayerFeatures: 89,
      sportsFields: 4,
      plazas: 3,
      roads: 27,
      bridges: 3,
      roadLayerFeatures: 30,
      waterBodies: 3,
      greens: 11,
      trees: 1527,
      landmarkOverlays: 5,
      boundary: 1,
      pendingConfirmation: 28,
    })
    expect(collection.features).toHaveLength(counts.totalFeatures)
    expect(formatReferenceCampusV2StatusText(counts)).toContain('参考数据（非测绘）')
    expect(formatReferenceCampusV2StatusText(counts)).toContain('1527 棵树')

    // 角色出生点取世纪广场中心，并落在 plaza 多边形内。
    const shiji = collection.features.find(feature => feature.id === 'bld-shiji-plaza')
    expect(collection.metadata.spawnPixel).toHaveLength(2)
    const [sx, sy] = collection.metadata.spawnPixel
    const ring = shiji.geometry.coordinates[0]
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
    const museum = collection.features.find(feature => feature.id === 'bld-museum')
    expect(museum).toBeTruthy()
    expect(museum.properties).toMatchObject({
      id: 'bld-museum',
      name: '中国工艺美术大师博物馆',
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
      source: 'satellite_trace',
      color: '#d8d1c2',
      isGateStructure: false,
      walkable: false,
      referenceData: true,
      surveyed: false,
    })
    expect(transform.verticalDisplayScale).toBe(REFERENCE_HEIGHT_DISPLAY_SCALE)
    expect(REFERENCE_HEIGHT_DISPLAY_SCALE).toBe(1)
    expect(transform.worldUnitsPerMeter).toBeCloseTo(1, 6)
    // 高度 = height_m 直接（米制），不再乘垂直夸张系数。
    expect(museum.properties.height).toBeCloseTo(16, 6)
    expect(museum.geometry.type).toBe('Polygon')
    const library = collection.features.find(feature => feature.id === 'bld-library')
    expect(library.properties.height_m).toBe(96)
    expect(library.properties.height).toBeCloseTo(96, 6)
    expect(library.properties.floors).toBe(24)
    const pending = featuresOfType('building').filter(feature => feature.properties.pending_confirmation === true)
    expect(pending).toHaveLength(28)
  })

  it('校门门楼 footprint 以 building 层低矮体块接入，保留 originalKind=gate', () => {
    const gates = featuresOfType('building').filter(feature => feature.properties.isGateStructure === true)
    expect(gates).toHaveLength(4)
    expect(gates.map(feature => feature.id).sort()).toEqual(['bld-east-gate', 'bld-nanshi-gate', 'bld-north-gate', 'bld-south-gate'])
    for (const gate of gates) {
      expect(gate.geometry.type).toBe('Polygon')
      expect(gate.properties).toMatchObject({
        featureType: 'building',
        category: 'campus-gate',
        originalKind: 'gate',
        kind: 'gate',
        height_m: expect.any(Number),
        isGateStructure: true,
        walkable: false,
      })
    }
  })

  it('平面场地映射为 sports / plaza 且不挤出高度', () => {
    expect(featuresOfType('sports')).toHaveLength(4)
    expect(featuresOfType('plaza')).toHaveLength(3)
    for (const feature of [...featuresOfType('sports'), ...featuresOfType('plaza')]) {
      expect(feature.geometry.type).toBe('Polygon')
      expect(feature.properties.walkable).toBe(true)
      expect(feature.properties.height).toBeUndefined()
      expect(feature.properties.height_m).toBe(0)
    }
    expect(featuresOfType('plaza').map(feature => feature.id)).toContain('bld-shiji-plaza')
  })

  it('道路 / 桥梁 / 水体 / 绿地 / 树木 / 地标叠加均按契约转换并保留源属性', () => {
    const roads = featuresOfType('road')
    expect(roads).toHaveLength(30)
    const northOuter = roads.find(feature => feature.id === 'road-north-outer')
    expect(northOuter.geometry.type).toBe('LineString')
    expect(northOuter.properties).toMatchObject({
      featureType: 'road',
      category: 'arterial',
      originalKind: 'arterial',
      width_m: 29,
      confidence: 'high',
      sourceConfidence: 'high',
      isBridge: false,
      source: 'satellite_trace',
      walkable: true,
    })
    expect(northOuter.properties.width).toBeCloseTo(29 * transform.scalePxPerMeter, 3)
    const osmPath = roads.find(feature => feature.id === 'path-lakeside-north')
    expect(osmPath.properties.license).toBe('ODbL-1.0')
    expect(osmPath.properties.attribution).toContain('OpenStreetMap')
    const bridges = roads.filter(feature => feature.properties.isBridge === true)
    expect(bridges).toHaveLength(3)
    expect(bridges.map(feature => feature.id)).toEqual(['bridge-jingming', 'bridge-chunhe', 'bridge-west'])
    for (const bridge of bridges) {
      expect(bridge.properties).toMatchObject({ featureType: 'road', category: 'bridge', isBridge: true, walkable: true })
      expect(bridge.properties.width).toBeGreaterThan(0)
    }

    const water = featuresOfType('water')
    expect(water).toHaveLength(3)
    expect(water.map(feature => feature.id)).toEqual(['water-moon-lake', 'water-west-north', 'water-west-south'])
    expect(water[0].properties).toMatchObject({
      featureType: 'water',
      category: 'water',
      confidence: 'medium',
      sourceConfidence: 'medium-high',
      baysCount: 3,
      hasShoreRing: true,
      walkable: false,
      source: 'satellite_water_mask_extract',
    })

    const greens = featuresOfType('green')
    expect(greens).toHaveLength(11)
    expect(greens.every(feature => feature.geometry.type === 'Polygon' && feature.properties.walkable === true)).toBe(true)

    const trees = featuresOfType('object')
    expect(trees).toHaveLength(1527)
    const firstTree = trees[0]
    expect(firstTree.id).toBe('tree-0001')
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
    // 树冠直径 2×3.4 = 6.8 m，对照 1.8 宽的像素树基础模型得到约 3.78 的米制缩放系数。
    expect(firstTree.properties.scale).toBeCloseTo((2 * 3.4) / 1.8, 3)

    const pois = featuresOfType('poi')
    expect(pois).toHaveLength(5)
    expect(pois.every(feature => feature.geometry.type === 'Point')).toBe(true)
    expect(featuresOfType('boundary')).toHaveLength(1)
    expect(featuresOfType('boundary')[0].properties.originalKind).toBe('ground')
  })

  it('坐标采用统一等比线性映射：所有要素在同一坐标系、在 mapBounds 内且比例不变', () => {
    expect(transform.method).toBe('uniform-scale-linear-fit-into-map-bounds')
    expect(transform.sourceBoundsM).toMatchObject({ minX: -1040, maxX: 560, minY: -900, maxY: 110, width: 1600, depth: 1010 })
    expect(transform.targetBoundsPx).toEqual(CAMPUS_PLAN_REFERENCE.mapBounds)
    // 1 世界单位 = 1 m：像素→世界比例严格等于 1 / scalePxPerMeter。
    expect(transform.worldUnitsPerMeter).toBeCloseTo(1, 6)
    expect(transform.worldUnitsPerPixel * transform.scalePxPerMeter).toBeCloseTo(1, 6)
    expect(collection.metadata.worldUnitsPerMeter).toBeCloseTo(1, 6)
    expect(collection.metadata.worldUnitsPerPixel).toBeCloseTo(transform.worldUnitsPerPixel, 6)
    // mapBounds 691×417 px 对应的世界范围约 1673.6×1010 m（内容包络 1600×1010 m 居中）。
    expect(collection.metadata.worldSize.width).toBeCloseTo(691 / transform.scalePxPerMeter, 1)
    expect(collection.metadata.worldSize.depth).toBeCloseTo(1010, 1)
    const worldTransform = resolveCampusWorldTransform(collection)
    expect(worldTransform.isMetricReference).toBe(true)
    expect(worldTransform.worldUnitsPerMeter).toBeCloseTo(1, 6)
    const pixel = worldTransform.pixelToWorld(...collection.metadata.spawnPixel)
    expect(pixel.x).toBeCloseTo(collection.metadata.spawnWorld.x, 2)
    expect(pixel.z).toBeCloseTo(collection.metadata.spawnWorld.z, 2)

    // 同一个变换用于所有要素：任取两个源点，其像素差 / 米制差在两个轴上等于同一个比例。
    const resolved = createReferenceV2Transform(REFERENCE_CAMPUS_V2_SOURCES)
    const a = resolved.meterToPixel([-1040, -900])
    const b = resolved.meterToPixel([560, 110])
    expect(a[0]).toBeCloseTo(transform.offsetPx.x, 1)
    expect(a[1]).toBeCloseTo(transform.offsetPx.y, 1)
    expect((b[0] - a[0]) / 1600).toBeCloseTo(transform.scalePxPerMeter, 4)
    expect((b[1] - a[1]) / 1010).toBeCloseTo(transform.scalePxPerMeter, 4)
    expect((b[0] - a[0]) / 1600).toBeCloseTo((b[1] - a[1]) / 1010, 6)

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
    expect(renderReport.summary).toMatchObject({ buildings: 89, roads: 30, areas: 21, objects: 1527 })

    const layers = getCampusSpatialLayers(collection)
    expect(layers.boundary).toBeTruthy()
    expect(layers.gates).toHaveLength(0)
    expect(layers.areas).toHaveLength(21)
    expect(layers.roads).toHaveLength(30)
    expect(layers.buildings).toHaveLength(89)
    expect(layers.objects).toHaveLength(1527)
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
      buildings: { expected: 89, rendered: 89 },
      roads: { expected: 30, rendered: 30 },
      areas: { expected: 21, rendered: 21 },
      objects: { expected: 1527, rendered: 1527 },
    })
    // 米制参考场景：内容包络约 1600×1010 世界单位（1 单位 = 1 m），不再是旧校园 150×90。
    const bounds = scene.userData.contentBounds
    expect(bounds.width).toBeGreaterThan(1580)
    expect(bounds.width).toBeLessThanOrEqual(collection.metadata.worldSize.width + 0.01)
    expect(bounds.depth).toBeGreaterThan(990)
    expect(bounds.depth).toBeLessThanOrEqual(collection.metadata.worldSize.depth + 0.01)
    expect(Math.abs(bounds.centerX)).toBeLessThan(0.5)
    expect(Math.abs(bounds.centerZ)).toBeLessThan(0.5)
    expect(scene.userData.worldTransform.isMetricReference).toBe(true)
    expect(scene.userData.playerSpawn.x).toBeCloseTo(collection.metadata.spawnWorld.x, 1)
    expect(scene.userData.playerSpawn.z).toBeCloseTo(collection.metadata.spawnWorld.z, 1)

    // 角色比例 1 不变（约 2.1 世界单位 ≈ 2.1 m）。
    const character = scene.getObjectByName('PixelExplorerSprite')
    const characterSize = new THREE.Box3().setFromObject(character).getSize(new THREE.Vector3())
    expect(characterSize.y).toBeGreaterThan(2.0)
    expect(characterSize.y).toBeLessThan(2.3)

    // 建筑平面尺寸 = 真实米数，高度直接等于 height_m。
    const museumFeature = collection.features.find(feature => feature.id === 'bld-museum')
    const museumRing = museumFeature.geometry.coordinates[0]
    const ringXs = museumRing.map(point => point[0])
    const ringYs = museumRing.map(point => point[1])
    const museumWorldWidth = (Math.max(...ringXs) - Math.min(...ringXs)) * transform.worldUnitsPerPixel
    const museumWorldDepth = (Math.max(...ringYs) - Math.min(...ringYs)) * transform.worldUnitsPerPixel
    const museumGroup = scene.children.find(child => child.userData?.buildingId === 'bld-museum')
    expect(museumGroup).toBeTruthy()
    expect(museumGroup.userData.buildingHeight).toBeCloseTo(16, 6)
    const museumBounds = new THREE.Box3().setFromObject(museumGroup).getSize(new THREE.Vector3())
    // 含墙厚/檐口外挑约 0.3–1 m，包围盒与真实轮廓米数一致（误差 < 2 m）。
    expect(Math.abs(museumBounds.x - museumWorldWidth)).toBeLessThan(2)
    expect(Math.abs(museumBounds.z - museumWorldDepth)).toBeLessThan(2)
  })

  it('参考底景建筑墙/屋顶按校园 Demo 规则逐栋取色，道路/水面使用与预转换配方一致的纯色材质', () => {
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
    // 89 栋建筑按校园 Demo 规则（同 feature id + originalKind + hashString）逐栋取墙色：
    // library #5f8792、culture #d8c9b6、gate #d8c7a7，其余按 kind 色板 hash；无像素贴图墙。
    expect(wallCount).toBe(89)
    expect(texturedWalls).toBe(0)
    expect(wallColors).toEqual({
      '5f8792': 1, cdd8d2: 2, cfd8d6: 2, cfd9de: 10, d3dfe1: 4, d6d1c5: 4, d6dcd3: 7,
      d7d5c9: 5, d8c7a7: 4, d8c9b6: 4, d8d2c1: 1, dbe2de: 6, dcd3c3: 5, dcd5c4: 5,
      ddd7c8: 2, e2d0b8: 6, e3d2b8: 2, e3d6c0: 9, e3ddcf: 1, e7c9a6: 3, e7dcc6: 5, e9d4b6: 1,
    })
    // 屋顶：library #c9d3d2、culture #5d5248、gate #8b6d57，其余 #e3ded1。
    expect(roofCount).toBe(89)
    expect(roofColors).toEqual({ e3ded1: 80, '8b6d57': 4, '5d5248': 4, c9d3d2: 1 })
    // 27 条普通道路按 ROAD_MATS（arterial/main/road/path/timber）+ 3 座桥 #bfae8b、3 处水体 #2f849f，均为纯色无贴图。
    expect(roadColors).toEqual({ '8e8c85': 4, a7a295: 7, b6b0a1: 9, d8cdb2: 6, a87f52: 1, bfae8b: 3 })
    expect(waterColors).toEqual({ '2f849f': 3 })
    expect(texturedRoads).toBe(0)
    expect(texturedWaters).toBe(0)
    // 参考草地为纯色 #93ab7d（去掉像素草地贴图），校外地坪为 Demo sea #c6d5d1。
    const ground = scene.getObjectByName('campus-ground-plain')
    expect(ground?.material?.color?.getHexString()).toBe('93ab7d')
    expect(ground?.material?.map).toBeFalsy()
    expect(scene.getObjectByName('campus-horizon-ground')?.material?.color?.getHexString()).toBe('c6d5d1')
  })

  it('参考底景绿地/广场/运动场/树木使用校园 Demo 调色板，树干与树冠实例色按 Demo 规则取色', () => {
    const scene = createCampusScene(THREE, collection)
    const materialColorOf = name => {
      const material = scene.getObjectByName(name)?.material
      return material?.color ? '#' + material.color.getHexString() : ''
    }
    // 绿地按 kind 映射 GREEN_MATS。
    expect(materialColorOf('area-green-lake-island')).toBe('#86ad6e')
    expect(materialColorOf('area-green-sw-woodland-main')).toBe('#4f7e55')
    expect(materialColorOf('area-green-east-park')).toBe('#7ea767')
    expect(materialColorOf('area-green-east-arterial-belt')).toBe('#71995d')
    expect(materialColorOf('area-turf-west-1')).toBe('#74a862')
    // 广场 #d9cfb8；跑道运动场外圈 #b56d58 + 内场 #5f8d69；非跑道场地取属性 color #668d70。
    expect(materialColorOf('area-bld-shiji-plaza')).toBe('#d9cfb8')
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
    expect(featureMeshColors('bld-ne-stadium')).toEqual(expect.arrayContaining(['#b56d58', '#5f8d69']))
    expect(featureMeshColors('bld-volleyball')).not.toContain('#5f8d69')
    let markingColor = ''
    scene.traverse(object => {
      if (!markingColor && object.isLine && object.userData?.objectType === 'sports-marking') {
        markingColor = '#' + object.material.color.getHexString()
      }
    })
    expect(markingColor).toBe('#e4e9d9')
    // 树干统一 #6e5641；树冠白底 + instanceColor，逐棵按 Demo 的 hashString 规则取色。
    const trunkMesh = scene.getObjectByName('metric-tree-trunk-instances')
    expect(trunkMesh?.material?.color?.getHexString()).toBe('6e5641')
    expect(trunkMesh?.count).toBe(1527)
    const crownVariant0 = scene.getObjectByName('metric-tree-instances-variant-0')
    const crownVariant1 = scene.getObjectByName('metric-tree-instances-variant-1')
    expect(crownVariant0?.material?.color?.getHexString()).toBe('ffffff')
    expect(crownVariant0?.instanceColor).toBeTruthy()
    expect(crownVariant1?.instanceColor).toBeTruthy()
    const instanceHex = (mesh, index) => new THREE.Color().fromBufferAttribute(mesh.instanceColor, index).getHexString()
    // Demo 取色：tree-0001（i=0, b, scatter）→ #719c61；tree-0002（i=1）→ #4b784f；tree-0003（i=2）→ #659560。
    expect(crownVariant0.userData.instanceFeatureIds[0]).toBe('tree-0001')
    expect(instanceHex(crownVariant0, 0)).toBe('719c61')
    expect(crownVariant1.userData.instanceFeatureIds[0]).toBe('tree-0002')
    expect(instanceHex(crownVariant1, 0)).toBe('4b784f')
    expect(crownVariant0.userData.instanceFeatureIds[1]).toBe('tree-0003')
    expect(instanceHex(crownVariant0, 1)).toBe('659560')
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
    // 1527 棵树 → 2 个树冠实例网格 + 1 个树干实例网格 + 1 个接触阴影实例网格。
    expect(instancedMeshes).toBe(4)
    expect(instancedNames).toContain('metric-tree-instances-variant-0')
    expect(instancedNames).toContain('metric-tree-instances-variant-1')
    expect(instancedNames).toContain('metric-tree-trunk-instances')
    expect(instancedNames).toContain('metric-tree-shadow-instances')
    // 树木 Feature 节点仍保留（碰撞/审计/拾取），但不各自挂 Mesh。
    const treeNodes = scene.children.filter(child => child.userData?.featureCategory === 'objects')
    expect(treeNodes).toHaveLength(1527)
    expect(treeNodes.every(node => node.userData.instancedRenderable === true)).toBe(true)
    expect(treeNodes.every(node => node.userData.collisionRadius > 0.2 && node.userData.collisionRadius < 1)).toBe(true)

    // 树木实例网格记录 instanceId -> featureId 映射，供拾取时从命中实例还原到树木要素；
    // 接触阴影覆盖整片树冠，不参与拾取。
    const treeInstanceMeshes = scene.children.filter(child => (
      child.isInstancedMesh && String(child.name).startsWith('metric-tree-instances-variant-')
    ))
    expect(treeInstanceMeshes).toHaveLength(2)
    const mappedTreeIds = treeInstanceMeshes.flatMap(mesh => mesh.userData.instanceFeatureIds || [])
    expect(mappedTreeIds).toHaveLength(1527)
    expect(new Set(mappedTreeIds).size).toBe(1527)
    expect(mappedTreeIds.every(id => treeNodes.some(node => node.userData.featureId === id))).toBe(true)
    const treeShadowMesh = scene.children.find(child => child.name === 'metric-tree-shadow-instances')
    expect(treeShadowMesh.userData.selectionIgnore).toBe(true)

    // 建筑基座独立挂在根节点下，附带 featureId 使点击基座边缘也能选中所属建筑（不写 buildingId 避免重复建筑）。
    const foundations = scene.children.filter(child => String(child.name).startsWith('building-foundation-'))
    expect(foundations).toHaveLength(89)
    expect(foundations.every(foundation => (
      foundation.userData.featureId === foundation.name.replace('building-foundation-', '')
      && foundation.userData.featureCategory === 'buildings'
      && foundation.userData.buildingId === undefined
    ))).toBe(true)

    // 89 栋建筑每栋窗/墙/檐口/层间线合并为少量 Mesh，总网格数远低于旧版数万零碎 Mesh。
    const museumGroup = scene.children.find(child => child.userData?.buildingId === 'bld-museum')
    expect(museumGroup.children.some(child => child.userData?.objectType === 'building-window')).toBe(true)
    expect(museumGroup.children.some(child => child.userData?.objectType === 'building-window-frame')).toBe(true)
    expect(museumGroup.children.filter(child => child.userData?.objectType === 'building-window').length).toBe(1)
    expect(museumGroup.children.filter(child => child.userData?.objectType === 'building-window-frame').length).toBe(1)
    expect(regularMeshes).toBeLessThan(2000)
  })

  it('按相机距离分档 LOD：总览仅保留建筑体量，近景恢复窗与装饰', () => {
    const scene = createCampusScene(THREE, collection)
    const lod = createReferenceCampusLod(THREE, scene)
    expect(lod.buildingCount).toBeGreaterThanOrEqual(80)
    const museumGroup = scene.children.find(child => child.userData?.buildingId === 'bld-museum')
    const museumCenter = new THREE.Box3().setFromObject(museumGroup).getCenter(new THREE.Vector3())
    const windowMesh = museumGroup.children.find(child => child.userData?.objectType === 'building-window')
    const frameMesh = museumGroup.children.find(child => child.userData?.objectType === 'building-window-frame')
    const wallMesh = museumGroup.children.find(child => child.userData?.objectType === 'building-wall')
    const roofMesh = museumGroup.children.find(child => child.userData?.objectType === 'building-roof')

    // 总览相机（约 900–1600 m 外）：全部建筑落到远档，只保留墙体/屋顶。
    expect(lod.update(new THREE.Vector3(0, 906, 906))).toBe(true)
    let stats = lod.getStats()
    expect(stats.farBuildings).toBe(stats.buildingCount)
    expect(stats.nearBuildings).toBe(0)
    expect(windowMesh.visible).toBe(false)
    expect(frameMesh.visible).toBe(false)
    expect(wallMesh.visible).toBe(true)
    expect(roofMesh.visible).toBe(true)
    expect(stats.detailMeshesVisible).toBe(0)

    // 中距离（320–780 m）：保留玻璃窗、隐藏窗框等装饰。
    const midCamera = museumCenter.clone().add(new THREE.Vector3(0, 0, REFERENCE_CAMPUS_LOD.nearDistance + 200))
    lod.update(midCamera)
    expect(windowMesh.visible).toBe(true)
    expect(frameMesh.visible).toBe(false)

    // 近景（≤320 m）：窗与窗框/檐口等细节全部恢复。
    const nearCamera = museumCenter.clone().add(new THREE.Vector3(0, 30, 30))
    expect(lod.update(nearCamera)).toBe(true)
    stats = lod.getStats()
    expect(stats.nearBuildings).toBeGreaterThan(0)
    expect(windowMesh.visible).toBe(true)
    expect(frameMesh.visible).toBe(true)
    // 再次以同一相机更新不应产生可见性变化（供按需渲染停止帧循环）。
    expect(lod.update(nearCamera)).toBe(false)
  })

  it('转换器是无副作用的纯函数，可对任意传入快照复现', () => {
    const first = convertReferenceCampusV2(REFERENCE_CAMPUS_V2_SOURCES)
    const second = convertReferenceCampusV2(REFERENCE_CAMPUS_V2_SOURCES)
    expect(second.metadata.counts).toEqual(first.metadata.counts)
    expect(second.features[0].geometry).toEqual(first.features[0].geometry)
    expect(second.features.length).toBe(first.features.length)
  })
})
