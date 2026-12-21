import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { CAMPUS_BUILDING_ASSET_CATALOG, CAMPUS_BUILDING_TEMPLATES, drawPixelBuildingPreview, selectBuildingEntranceEdge, getBuildingFloorLayout, createGableRoofVertices, getGableRoofLayout, normalizeBuildingParameters, validateBuildingFootprint, getFacadeWindowPositions, createPixelBuilding, createCampusMaterials, createMetricTreeCrownGeometry, createMetricTreeTrunkGeometry, getMetricTreeCollisionRadius } from './campusAssetLibrary.js'

describe('shared campus building assets', () => {
  it('creates a ridge-based gable roof for a convex rectangular footprint', () => {
    const vertices = createGableRoofVertices([
      { x: -4, y: -2 }, { x: 4, y: -2 }, { x: 4, y: 2 }, { x: -4, y: 2 },
    ], 4, 1.2)
    expect(vertices).toHaveLength(36)
    const ys = vertices.filter((value, index) => index % 3 === 1)
    expect(Math.max(...ys)).toBeCloseTo(5.2, 6)
    expect(Math.min(...ys)).toBe(4)
  })
  it('falls back for unsupported concave or non-quadrilateral roof outlines', () => {
    expect(createGableRoofVertices([
      { x: 0, y: 0 }, { x: 4, y: 0 }, { x: 2, y: 1 }, { x: 0, y: 4 },
    ], 4, 1)).toBeNull()
    expect(createGableRoofVertices([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }], 4, 1)).toBeNull()
  })

  it('uses one ridge layout for roof surfaces and ridge decoration', () => {
    const points = [
      { x: -5, y: -2 }, { x: 5, y: -2 }, { x: 4, y: 2 }, { x: -4, y: 2 },
    ]
    const layout = getGableRoofLayout(points)
    const vertices = createGableRoofVertices(points, 3, 1)
    expect(layout).not.toBeNull()
    expect(vertices).toHaveLength(36)
    const ridgeVertices = vertices.filter((value, index) => index % 3 === 1 && value === 4)
    expect(ridgeVertices.length).toBeGreaterThan(0)
    expect(layout.ridgeStart).toEqual({
      x: (layout.contour[3].x + layout.contour[0].x) / 2,
      y: (layout.contour[3].y + layout.contour[0].y) / 2,
    })
    expect(getGableRoofLayout([
      { x: 0, y: 0 }, { x: 4, y: 0 }, { x: 2, y: 1 }, { x: 0, y: 4 },
    ])).toBeNull()
  })

  it('calculates consistent floor heights, window levels and floor bands', () => {
    const layout = getBuildingFloorLayout(12, 4, 0.8)
    expect(layout.floors).toBe(4)
    expect(layout.floorHeight).toBe(3)
    layout.windowCenters.forEach((center, index) => expect(center).toBeCloseTo(1.68 + index * 3, 8))
    expect(layout.bandHeights).toEqual([3, 6, 9])
    expect(layout.windowHeight).toBeLessThanOrEqual(1.26)
  })
  it('rejects non-positive building height', () => {
    expect(() => getBuildingFloorLayout(0, 3)).toThrow('建筑总高度必须大于 0')
  })

  it('normalizes invalid building parameters into safe geometry ranges', () => {
    const normalized = normalizeBuildingParameters(CAMPUS_BUILDING_TEMPLATES['教学楼'], {
      height: -20,
      floors: 30,
      roofRise: 999,
      windowDensity: 100,
      windowWidth: 0,
      windowHeight: -2,
      doorWidth: 100,
      roofStyle: 'unsupported',
    })
    expect(normalized.height).toBe(1)
    expect(normalized.floors).toBe(1)
    expect(normalized.roofRise).toBeCloseTo(0.6)
    expect(normalized.windowDensity).toBe(3)
    expect(normalized.windowWidth).toBe(0.28)
    expect(normalized.windowHeight).toBe(0.2)
    expect(normalized.doorWidth).toBe(5)
    expect(normalized.roofStyle).toBe('pitched')
  })
  it('preserves template defaults when overrides are empty or non-numeric', () => {
    const preset = CAMPUS_BUILDING_TEMPLATES['图书馆']
    const normalized = normalizeBuildingParameters(preset, { height: '', floors: 'invalid', roofRise: null })
    expect(normalized.height).toBe(preset.height)
    expect(normalized.floors).toBe(preset.floors)
    expect(normalized.roofRise).toBe(preset.roofRise)
    expect(normalized.roofStyle).toBe('glass')
  })

  it('uses a configured entrance edge and falls back to the longest edge', () => {
    const edges = [{ index: 0, length: 4 }, { index: 1, length: 9 }, { index: 2, length: 6 }]
    expect(selectBuildingEntranceEdge(edges, 2)).toBe(edges[2])
    expect(selectBuildingEntranceEdge(edges, 99)).toBe(edges[1])
    expect(selectBuildingEntranceEdge(edges, null)).toBe(edges[1])
    expect(selectBuildingEntranceEdge([])).toBeNull()
  })
  it('validates building footprints and detects self-intersections', () => {
    expect(validateBuildingFootprint([[0, 0], [8, 0], [8, 5], [0, 5]]).valid).toBe(true)
    expect(validateBuildingFootprint([[0, 0], [4, 4], [0, 4], [4, 0]]).errors).toContain('建筑轮廓存在自相交边线')
    expect(validateBuildingFootprint([[0, 0], [1, 1], [2, 2]]).errors).toContain('建筑轮廓面积为零或过小')
    expect(validateBuildingFootprint([[0, 0], [0, 0], [0, 0]]).valid).toBe(false)
  })


  it('rebuilds concave building walls, facade and roof from the exact polygon footprint', () => {
    const sharedMaterial = new THREE.MeshStandardMaterial({ color: '#b9c6c2' })
    const materials = new Proxy({}, { get: () => sharedMaterial })
    const shape = new THREE.Shape([
      new THREE.Vector2(-6, -5),
      new THREE.Vector2(6, -5),
      new THREE.Vector2(6, 1),
      new THREE.Vector2(1, 1),
      new THREE.Vector2(1, 5),
      new THREE.Vector2(-6, 5),
    ])
    const building = createPixelBuilding(THREE, {
      footprint: shape,
      width: 12,
      depth: 10,
      height: 7.2,
      floors: 2,
      template: '教学楼',
      materials,
      label: 'polygon-building-test',
    })
    const roof = building.children.find(child => child.userData.objectType === 'building-roof')
    expect(roof).toBeTruthy()
    expect(roof.userData.roofStyle).toBe('flat')
    roof.geometry.computeBoundingBox()
    expect(roof.geometry.boundingBox.min.x).toBeCloseTo(-6, 5)
    expect(roof.geometry.boundingBox.max.x).toBeCloseTo(6, 5)
    expect(roof.geometry.boundingBox.min.z).toBeCloseTo(-5, 5)
    expect(roof.geometry.boundingBox.max.z).toBeCloseTo(5, 5)
    expect(building.children.filter(child => child.userData.objectType === 'building-cornice')).toHaveLength(6)
    const entranceWalls = building.children.filter(child => child.userData.objectType === 'building-wall' && child.userData.edgeIndex === 0)
    expect(entranceWalls).toHaveLength(3)
    expect(entranceWalls.some(child => child.geometry.parameters.height < 7.2)).toBe(true)
    expect(building.children.filter(child => child.userData.objectType === 'building-wall')).toHaveLength(8)
    expect(building.userData.floorCount).toBe(2)
    expect(building.userData.collisionSegments).toHaveLength(7)
    expect(building.userData.collisionSegments.every(segment => segment.thickness > 0)).toBe(true)
    expect(building.userData.indoorEntrance.edgeIndex).toBe(0)
    expect(building.userData.indoorEntrance.radius).toBeGreaterThan(2)
  })

  it('keeps facade windows inside short edges and prevents overlap at high density', () => {
    expect(getFacadeWindowPositions(1.1, 0.6, 3)).toEqual([])
    const positions = getFacadeWindowPositions(12, 0.6, 3)
    expect(positions.length).toBeGreaterThan(0)
    positions.slice(1).forEach((position, index) => {
      expect(position - positions[index]).toBeGreaterThanOrEqual(0.92 - 1e-8)
    })
  })
  it('reserves the entrance opening when placing facade windows', () => {
    const positions = getFacadeWindowPositions(12, 0.6, 1, 6, 1.1)
    expect(positions.every(position => Math.abs(position - 6) >= 1.46)).toBe(true)
  })

  it('exposes one editor asset for every 3D building template', () => {
    expect(CAMPUS_BUILDING_ASSET_CATALOG.map(item => item.template)).toEqual(Object.keys(CAMPUS_BUILDING_TEMPLATES))
    expect(CAMPUS_BUILDING_ASSET_CATALOG.every(item => item.id.startsWith('building-'))).toBe(true)
  })

  it('draws a pixel preview using the selected building template', () => {
    const context = {
      save: vi.fn(), restore: vi.fn(), fillRect: vi.fn(), strokeRect: vi.fn(),
    }
    Object.defineProperty(context, 'fillStyle', { set: vi.fn() })
    Object.defineProperty(context, 'strokeStyle', { set: vi.fn() })
    Object.defineProperty(context, 'lineWidth', { set: vi.fn() })

    drawPixelBuildingPreview(context, {
      x: 2, y: 3, width: 5, height: 4, tileSize: 16, template: '图书馆', selected: true,
    })

    expect(context.save).toHaveBeenCalledOnce()
    expect(context.fillRect).toHaveBeenCalled()
    expect(context.strokeRect).toHaveBeenCalledOnce()
    expect(context.restore).toHaveBeenCalledOnce()
  })

  it('rejects invalid canvas geometry', () => {
    expect(() => drawPixelBuildingPreview({}, { x: 0, y: 0, width: 0, height: 4, tileSize: 16 })).toThrow('建筑二维预览参数无效')
  })

  it('keeps legacy campus palette colors while providing reference Demo palette materials', () => {
    const materials = createCampusMaterials(THREE)
    // 旧校园像素色板保持不变。
    expect(materials.grassPlain.color.getHexString()).toBe('87a966')
    expect(materials.wallCream.color.getHexString()).toBe('e7d2a5')
    expect(materials.roofRed.color.getHexString()).toBe('a85f4e')
    expect(materials.waterShallow.color.getHexString()).toBe('91d0c0')
    expect(materials.leaf.color.getHexString()).toBe('4f8050')
    expect(materials.leafLight.color.getHexString()).toBe('79a65b')
    expect(materials.leafDark.color.getHexString()).toBe('365f45')
    expect(materials.trunk.color.getHexString()).toBe('806044')
    // 参考底景（校园 Demo 配色）纯色路/水材质与预转换配方 surfaceColor / waterColor 保持一致。
    expect(materials.pathPlain.color.getHexString()).toBe('b6b0a1')
    expect(materials.pathPlain.map).toBeFalsy()
    expect(materials.waterPlain.color.getHexString()).toBe('2f849f')
    expect(materials.waterPlain.map).toBeFalsy()
    expect(materials.referenceGround.color.getHexString()).toBe('93ab7d')
    expect(materials.referenceHorizon.color.getHexString()).toBe('c6d5d1')
    expect(materials.referenceShore.color.getHexString()).toBe('cbbf9c')
    expect(materials.referenceRoadArterial.color.getHexString()).toBe('8e8c85')
    expect(materials.referenceRoadMain.color.getHexString()).toBe('a7a295')
    expect(materials.referenceRoadRoad.color.getHexString()).toBe('b6b0a1')
    expect(materials.referenceRoadPath.color.getHexString()).toBe('d8cdb2')
    expect(materials.referenceRoadTimber.color.getHexString()).toBe('a87f52')
    expect(materials.referenceRoadCurb.color.getHexString()).toBe('cfc5ae')
    expect(materials.referenceRoadMedian.color.getHexString()).toBe('6f9a5f')
    expect(materials.referenceBridgeSurface.color.getHexString()).toBe('bfae8b')
    expect(materials.referenceBridgeCurb.color.getHexString()).toBe('9c8c6f')
    expect(materials.referenceWindow.color.getHexString()).toBe('6f9ca5')
    expect(materials.referenceWindowTrim.color.getHexString()).toBe('f0ece1')
    expect(materials.referenceTreeTrunk.color.getHexString()).toBe('6e5641')
  })

  it('supports metric-scale reference buildings beyond the legacy 80 m height clamp and batches parts', () => {
    const materials = createCampusMaterials(THREE)
    const building = createPixelBuilding(THREE, {
      width: 46,
      depth: 92,
      height: 96,
      floors: 24,
      template: '图书馆',
      materials,
      metricScale: true,
      label: 'metric-library-test',
    })
    expect(building.userData.buildingHeight).toBeCloseTo(96, 6)
    const windowMeshes = building.children.filter(child => child.userData.objectType === 'building-window')
    const frameMeshes = building.children.filter(child => child.userData.objectType === 'building-window-frame')
    expect(windowMeshes).toHaveLength(1)
    expect(frameMeshes).toHaveLength(1)
    expect(windowMeshes[0].userData.lodTier).toBe('window')
    expect(frameMeshes[0].userData.lodTier).toBe('detail')
    expect(windowMeshes[0].castShadow).toBe(false)
    const wallMeshes = building.children.filter(child => child.userData.objectType === 'building-wall')
    expect(wallMeshes).toHaveLength(1)
    expect(wallMeshes[0].castShadow).toBe(true)
    // 合并后的建筑部件数量远小于逐窗/逐段 Mesh 的旧实现。
    expect(building.children.length).toBeLessThan(20)
  })

  it('builds metric tree crown and trunk unit geometries for per-tree instance colors', () => {
    const crown0 = createMetricTreeCrownGeometry(THREE, 0)
    const crown1 = createMetricTreeCrownGeometry(THREE, 1)
    const trunk = createMetricTreeTrunkGeometry(THREE)
    // 树冠按三层盒体合并（每盒 24 顶点），树干单独一个盒体；颜色由实例色提供。
    expect(crown0.attributes.position.count).toBe(3 * 24)
    expect(crown1.attributes.position.count).toBe(3 * 24)
    expect(trunk.attributes.position.count).toBe(24)
    expect(crown0.attributes.color).toBeFalsy()
    crown0.computeBoundingBox()
    trunk.computeBoundingBox()
    // 单位几何：冠幅直径 2（crownRadius=1），树高约 1（height=1）。
    expect(crown0.boundingBox.max.x).toBeCloseTo(1, 5)
    expect(crown0.boundingBox.min.x).toBeCloseTo(-1, 5)
    expect(crown0.boundingBox.max.y).toBeCloseTo(0.995, 5)
    expect(trunk.boundingBox.max.y).toBeCloseTo(0.46, 5)
    expect(getMetricTreeCollisionRadius(3.4)).toBeGreaterThan(0.25)
    expect(getMetricTreeCollisionRadius(3.4)).toBeLessThan(0.45)
  })
})
